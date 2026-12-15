import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { readStudioHtml, registerStudioApis } from '../sidecars/studio/main.mjs';

test('bundled rename receiver only sends exact authenticated POSTs for its own parent and origin', async () => {
  const html = readStudioHtml();
  const routes = new Map();
  registerStudioApis({ api(route, handler, method) { routes.set(route, method); } });
  for (const action of ['read', 'save', 'run']) assert.equal(routes.get('/api/smart-rename/' + action), 'POST');
  const handlers = new Map(), calls = [], replies = [];
  const parent = { postMessage: (...args) => replies.push(args) };
  const origin = 'https://127.0.0.1:1234';
  const window = { parent, location: { ancestorOrigins: [origin] }, addEventListener: (name, fn) => handlers.set(name, fn),
    sidecar: { fetch: (route, options) => { calls.push({ route, ...options }); return Response.json({ ok: true }); } } };
  const definitions = ['const apiFetch =', 'function studioDockParentOrigin(', 'function installSmartRenameReceiver(']
    .map(start => {
      const i = html.indexOf(start);
      assert.ok(i > 0);
      return html.slice(i, html.indexOf('\n    }', i) + 6);
    });
  vm.runInNewContext(definitions.join(';\n') + ';installSmartRenameReceiver(window, {});', { window, URL });
  const data = { type: 'ag-cs:rename-run', requestId: randomUUID(), conversationId: randomUUID() };
  const receive = handlers.get('message');
  await receive({ source: {}, origin, data });
  await receive({ source: parent, origin: 'https://localhost', data });
  await receive({ source: parent, origin, data: { ...data, transcriptPath: 'external' } });
  assert.equal(calls.length, 0);
  await receive({ source: parent, origin, data: { ...data, type: 'ag-cs:rename-probe' } });
  assert.equal(replies[0][0].result.ready, true);
  assert.equal(calls.length, 0);
  await receive({ source: parent, origin, data });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].route, '/api/smart-rename/run');
  assert.deepEqual(JSON.parse(calls[0].body), { requestId: data.requestId, conversationId: data.conversationId });
  assert.equal(replies.at(-1)[1], origin);
});
