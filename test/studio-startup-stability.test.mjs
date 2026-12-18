import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import cdp from '../src/cdp.js';
import lifecycle from '../src/lifecycle.js';
import { callLanguageServer } from '../sidecars/studio/server/host-services.mjs';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const temp = (t) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-start-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
async function listen(t, server) {
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { server.close(ok); server.closeAllConnections(); }));
  return server.address().port;
}

// Generate an ephemeral self-signed loopback cert in memory (no static key material in repo).
function createLoopbackSelfSignedCert() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const len = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]));
  const tag = (t, ...parts) => { const b = Buffer.concat(parts); return Buffer.concat([Buffer.from([t]), len(b.length), b]); };
  const seq = (...p) => tag(0x30, ...p);
  const oid = (bytes) => tag(0x06, Buffer.from(bytes));
  const int = (n) => tag(0x02, Buffer.from([n]));
  const sigAlg = seq(oid([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02])); // ecdsa-with-SHA256
  const dn = seq(tag(0x31, seq(oid([0x55, 0x04, 0x03]), tag(0x0c, Buffer.from('localhost')))));
  const validity = seq(tag(0x18, Buffer.from('20200101000000Z')), tag(0x18, Buffer.from('20990101000000Z')));
  const basicConstraints = seq(oid([0x55, 0x1d, 0x13]), tag(0x01, Buffer.from([0xff])), tag(0x04, seq(tag(0x01, Buffer.from([0xff])))));
  const san = seq(oid([0x55, 0x1d, 0x11]), tag(0x04, seq(
    tag(0x87, Buffer.from([127, 0, 0, 1])),
    tag(0x87, Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])),
    tag(0x82, Buffer.from('localhost')),
  )));
  const tbs = seq(tag(0xa0, int(2)), int(1), sigAlg, dn, validity, dn, publicKey.export({ type: 'spki', format: 'der' }), tag(0xa3, seq(basicConstraints, san)));
  const der = seq(tbs, sigAlg, tag(0x03, Buffer.from([0x00]), sign('sha256', tbs, privateKey)));
  const cert = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`;
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert };
}

test('proxy spellings share an ordered, idempotent union; wildcard still means bypass all', () => {
  const env = { NO_PROXY: 'corp.EXAMPLE, localhost,', no_proxy: 'corp.example OTHER:443,::1' };
  cdp.ensureLoopbackNoProxy(env);
  assert.equal(env.NO_PROXY, 'corp.EXAMPLE,localhost,OTHER:443,::1,127.0.0.1,[::1]');
  assert.equal(env.no_proxy, env.NO_PROXY);
  const first = { ...env };
  cdp.ensureLoopbackNoProxy(env);
  assert.deepEqual(env, first);
  const all = { NO_PROXY: 'corp.example', no_proxy: '*' };
  assert.deepEqual(cdp.ensureLoopbackNoProxy(all), { NO_PROXY: '*', no_proxy: '*' });
  assert.match(cdp.ensureLoopbackNoProxy({ NO_PROXY: 'corp.example,*' }).NO_PROXY, /^corp\.example,\*,localhost,/);
});

test('startup falls back on an unusable state directory, never into the install tree', (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'file');
  fs.writeFileSync(file, 'x');
  for (const stateDir of [path.join(file, 'state'), path.join(root, 'sidecars')]) {
    let actual;
    const result = cdp.prepareBackgroundProcess({ stateDir, fallbackDir: dir, env: {}, chdir: d => { actual = d; } });
    assert.equal(result.changedDir, true);
    assert.equal(actual, dir);
  }
});

test('real sidecar startup releases install cwd and keeps assets, LS, CDP & WebSocket usable behind a proxy', async (t) => {
  const tmp = temp(t), plugin = path.join(tmp, 'install'), state = path.join(tmp, 'plugin_data');
  const studio = path.join(plugin, 'sidecars', 'studio');
  fs.cpSync(path.join(root, 'src'), path.join(plugin, 'src'), { recursive: true });
  fs.cpSync(path.join(root, 'sidecars', 'studio'), studio, { recursive: true, filter: p => path.basename(p) !== 'node_modules' });
  const sdk = path.join(studio, 'node_modules', 'sidecar_sdk');
  fs.mkdirSync(sdk, { recursive: true });
  fs.writeFileSync(path.join(sdk, 'package.json'), '{"type":"module","exports":"./index.js"}');
  fs.writeFileSync(path.join(sdk, 'index.js'), `
    export const Response = globalThis.Response;
    export class SidecarApp {
      page(_url, render) { this.render = render; }
      api() {}
      async run() { if (!(await this.render().text()).includes('<html')) throw new Error('Missing HTML'); }
    }`);

  const direct = [];
  const target = http.createServer((req, res) => {
    direct.push([req.url, req.headers['x-antigravity-csrf-token']]);
    res.end(req.url === '/json/list' ? '[]' : '{}');
  });
  target.on('upgrade', (req, socket) => {
    direct.push([req.url]);
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.once('data', () => socket.end(Buffer.from([0x88, 0])));
  });
  const port = await listen(t, target);
  let proxyHits = 0;
  const proxy = http.createServer((_req, res) => { ++proxyHits; res.writeHead(502).end(); });
  proxy.on('connect', (_req, sock) => { ++proxyHits; sock.end('HTTP/1.1 502 Blocked\r\n\r\n'); });
  const proxyUrl = 'http://127.0.0.1:' + await listen(t, proxy);

  const asImport = rel => JSON.stringify(pathToFileURL(path.join(plugin, rel)).href);
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import { randomUUID } from 'node:crypto';
    import { setTimeout as delay } from 'node:timers/promises';
    const before = [process.cwd(), process.env.NO_PROXY, process.env.no_proxy];
    const main = await import(${asImport('sidecars/studio/main.mjs')});
    assert.deepEqual([process.cwd(), process.env.NO_PROXY, process.env.no_proxy], before);
    assert.equal(fs.existsSync(process.env.AGY_CLAUDE_STUDIO_STATE_DIR), false);
    await main.startStudioSidecar();
    assert.equal(fs.realpathSync.native(process.cwd()), fs.realpathSync.native(process.env.AGY_CLAUDE_STUDIO_STATE_DIR));
    assert.equal(process.env.NO_PROXY, process.env.no_proxy);
    const { default: cdp } = await import(${asImport('src/cdp.js')});
    assert.deepEqual(await cdp.listPages(${port}), []);
    (await cdp.CdpSession.connect('ws://127.0.0.1:${port}/devtools')).close();
    const { callLanguageServer } = await import(${asImport('sidecars/studio/server/host-services.mjs')});
    assert.deepEqual(await callLanguageServer('Test', {}), { ok: true, data: {} });
    // Publish after startup. The live timer must pick up the Stop using the
    // Sidecar's transport. This fixture returns an empty conversation record.
    const { default: core } = await import(${asImport('src/smart-rename-core.js')});
    const { runAutoRename } = await import(${asImport('sidecars/studio/server/smart-rename.mjs')});
    const dataDir = process.env.AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR;
    assert.ok(core.saveConfig(dataDir, 'turn1').ok);
    await runAutoRename({ conversationId: randomUUID(), autoMode: 'turn1', stopTime: Date.now() }, { env: {}, dataDir });
    const error = dataDir + '/smart-rename-last-error.json';
    const deadline = Date.now() + 6000;
    while (!fs.existsSync(error) && Date.now() < deadline) await delay(25);
    assert.equal(JSON.parse(fs.readFileSync(error)).reason, 'host_unavailable');
    console.log('direct');
  `], { cwd: studio, timeout: 15000, env: {
    ...process.env, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxyUrl, http_proxy: proxyUrl,
    HTTPS_PROXY: proxyUrl, https_proxy: proxyUrl, NO_PROXY: 'corp.invalid', no_proxy: 'corp.invalid',
    ANTIGRAVITY_SIDECAR_UI_TOKEN: 'fixture', AGY_CLAUDE_STUDIO_STATE_DIR: state,
    AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR: state, AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG: path.join(tmp, 'host.json'),
    ANTIGRAVITY_CSRF_TOKEN: 'fixture', ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:' + port,
  } });
  assert.match(stdout, /direct/);
  assert.ok(direct.some(([route]) => route === '/json/list'));
  assert.ok(direct.some(([route]) => route === '/devtools'));
  assert.ok(direct.some(([route, csrf]) => route.endsWith('/Test') && csrf === 'fixture'));
  assert.ok(direct.some(([route, csrf]) => route.endsWith('/GetConversation') && csrf === 'fixture'));
  assert.equal(proxyHits, 0);
});

test('loopback self-signed TLS only establishes watchdog liveness, never authorizes an HTTP request', async (t) => {
  const { key: fixtureKey, cert: fixtureCert } = createLoopbackSelfSignedCert();
  let httpRequests = 0;
  const server = https.createServer({ key: fixtureKey, cert: fixtureCert }, (_req, res) => { ++httpRequests; res.end('{}'); });
  const port = await listen(t, server);
  const addr = 'https://127.0.0.1:' + port;
  const watch = lifecycle.startHostWatchdog({ lsAddress: addr, maxLsFailures: 1 });
  t.after(watch.stop);
  await watch.checkNow();
  assert.equal(watch.isTriggered(), false);
  const result = await callLanguageServer('Test', {}, { env: { ANTIGRAVITY_LS_ADDRESS: addr, ANTIGRAVITY_CSRF_TOKEN: 'fixture' } });
  assert.equal(result.ok, false, 'untrusted TLS is not sufficient for an RPC');
  await assert.rejects(fetch(addr + '/external'), 'ordinary fetch still verifies certificates');
  assert.equal(httpRequests, 0);
  // With explicitly trusted local CA material, the very same RPC succeeds via normal TLS.
  const ca = path.join(temp(t), 'test-ca.pem');
  fs.writeFileSync(ca, fixtureCert);
  const moduleUrl = new URL('../sidecars/studio/server/host-services.mjs', import.meta.url).href;
  await run(process.execPath, ['--input-type=module', '-e', `
    import { callLanguageServer } from ${JSON.stringify(moduleUrl)};
    import assert from 'node:assert/strict';
    assert.equal((await callLanguageServer('Test', {})).ok, true);
  `], { env: { ...process.env, NODE_EXTRA_CA_CERTS: ca, NODE_USE_ENV_PROXY: '0',
    ANTIGRAVITY_LS_ADDRESS: addr, ANTIGRAVITY_CSRF_TOKEN: 'fixture' } });
  assert.equal(httpRequests, 1);
  await new Promise(ok => server.close(ok));
  await watch.checkNow();
  assert.equal(watch.isTriggered(), true, 'no peer is not evidence of life');
});

test('non-loopback TLS errors stay failures; probes never follow a redirect', async (t) => {
  const failure = Object.assign(new Error('untrusted fixture'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
  const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.hostname, 'ls.example.invalid');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.dispatcher, undefined);
    throw failure;
  });
  await assert.rejects(lifecycle.probeHostLiveness('https://ls.example.invalid/healthz', 500), err => err === failure);
  assert.equal(request.mock.callCount(), 1);
});

test('host address must be an HTTP(S) origin; malformed and credential-bearing input is not dialed', async () => {
  for (const raw of ['https://name:password@localhost', 'https://localhost/extra', 'http://localhost/?q=1', 'not a host', 'ftp://localhost']) {
    assert.equal(lifecycle.normalizeLsHealthzUrl(raw), null);
    const out = await callLanguageServer('Test', {}, { env: { ANTIGRAVITY_LS_ADDRESS: raw, ANTIGRAVITY_CSRF_TOKEN: 'x' },
      fetchFn: () => assert.fail('invalid address should not be fetched') });
    assert.equal(out.reason, 'invalid_ls_address');
  }
  assert.equal(lifecycle.normalizeLsHealthzUrl('[::1]:4321'), 'http://[::1]:4321/healthz');
});
