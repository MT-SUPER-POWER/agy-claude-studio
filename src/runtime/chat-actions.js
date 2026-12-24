(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createChatActions(runtime) {
  const {
    forkCore, nodeContains, setTimeout, clearTimeout, getLang, uiText, resolveCascadeId,
    findHostReduxStore, SETTINGS_SEC_ID,
  } = runtime;

  // Chat links, message images, installed plugin cards and the right-hand workspace tree.
  const FILE_MENU_CLS = 'ag-cs-file-menu';
  const FILE_TOAST_CLS = 'ag-cs-file-toast';
  const MENU_FLAGS = { chat: 'fileLinkContextMenu', image: 'imageContextMenu', plugin: 'pluginCardContextMenu', tree: 'fileTreeContextMenu' };
  const menuEpoch = { chat: 0, image: 0, plugin: 0, tree: 0 };
  const pendingFileActions = new Map();
  const downloadUrls = new Map();
  let nextFileActionId = 0;
  let openFileMenu = null;
  let fileToastEl = null;
  let fileToastTimer = null;

  function menuEnabled(source, config = runtime.cfg) {
    return !runtime.destroyed && Boolean(MENU_FLAGS[source] && config[MENU_FLAGS[source]] !== false);
  }

  function clearFileLinkToast() {
    if (fileToastTimer) clearTimeout(fileToastTimer);
    fileToastTimer = null;
    fileToastEl?.remove();
    fileToastEl = null;
  }

  function showFileLinkToast(source, message, isError = false) {
    if (!menuEnabled(source) || !message || !document.body) return;
    clearFileLinkToast();
    const el = document.createElement('div');
    el.className = FILE_TOAST_CLS + (isError ? ' is-error' : '');
    el.menuSource = source;
    el.setAttribute('data-ag-no-i18n', '1');
    el.setAttribute('role', 'status');
    el.textContent = message;
    document.body.appendChild(el);
    fileToastEl = el;
    fileToastTimer = setTimeout(clearFileLinkToast, 2000);
  }

  function closeFileLinkMenu() {
    if (!openFileMenu) return;
    openFileMenu.remove();
    openFileMenu = null;
    for (const [id, pending] of pendingFileActions) {
      if (pending.mode !== 'list-tools') continue;
      clearTimeout(pending.timer);
      pendingFileActions.delete(id);
    }
  }

  function releaseDownload(url) {
    clearTimeout(downloadUrls.get(url));
    downloadUrls.delete(url);
    URL.revokeObjectURL(url);
  }

  function refreshFileMenus(previous, teardown = false) {
    for (const source of Object.keys(MENU_FLAGS)) {
      if (!teardown && (!menuEnabled(source, previous) || menuEnabled(source))) continue;
      menuEpoch[source]++;
      if (openFileMenu?.menuSource === source) closeFileLinkMenu();
      if (fileToastEl?.menuSource === source) clearFileLinkToast();
      for (const [id, pending] of pendingFileActions) {
        if (pending.source !== source) continue;
        clearTimeout(pending.timer);
        pendingFileActions.delete(id);
      }
      if (source === 'image') for (const url of downloadUrls.keys()) releaseDownload(url);
    }
  }

  function decodeLocalFileUriForDisplay(rawUri) {
    if (typeof rawUri !== 'string' || rawUri.length > 4096 || /[\x00-\x1f\x7f"\\]/.test(rawUri)) return null;
    // Inspect before URL normalization, which would silently erase dot segments.
    const match = /^file:\/\/(\/[^?#]*)(?:#L?([1-9]\d{0,7})(?::C?[1-9]\d{0,7})?(?:-L?([1-9]\d{0,7})(?::C?[1-9]\d{0,7})?)?)?$/i.exec(rawUri);
    if (!match || /%2f|%5c/i.test(match[1])) return null;
    let decoded;
    try { decoded = decodeURIComponent(match[1]); } catch { return null; }
    if (decoded.includes('//') || /[\x00-\x1f\x7f"\\]/.test(decoded) || decoded.split('/').some(s => s === '.' || s === '..')) return null;
    if (/^\/[A-Za-z]\|(?:\/|$)/.test(decoded)) return null;
    const isWinPath = /^\/[A-Za-z]:(?:\/|$)/.test(decoded);
    if (isWinPath && (/[<>|?*:]/.test(decoded.slice(3)) || decoded.slice(3).split('/').some(part =>
      /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)))) return null;
    const start = match[2] ? Number.parseInt(match[2], 10) : null;
    const end = match[3] ? Number.parseInt(match[3], 10) : start;
    if (start !== null && (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start)) return null;
    const cleanUri = 'file://' + decoded.split('/').map((seg, idx) => (isWinPath && idx === 1 ? seg : encodeURIComponent(seg))).join('/');
    const fullPath = isWinPath ? decoded.slice(1).replace(/\//g, '\\') : decoded;
    const sep = isWinPath ? '\\' : '/';
    const clean = fullPath.replace(/[\\/]+$/, '');
    const idx = clean.lastIndexOf(sep);
    return {
      fullPath,
      baseName: clean.slice(idx + 1) || fullPath,
      dirName: idx < 0 ? '' : clean.slice(0, idx),
      uri: rawUri,
      cleanUri,
      ...(start !== null ? { startLine: start, endLine: end } : {}),
    };
  }

  function localPathInfo(value) {
    if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value)) return null;
    if (/^file:\/\//i.test(value)) return decodeLocalFileUriForDisplay(value);
    const win = /^[A-Za-z]:[\\/]/.test(value);
    if (!win && (!value.startsWith('/') || /\\/.test(value))) return null;
    const path = win ? '/' + value.replace(/\\/g, '/') : value;
    return decodeLocalFileUriForDisplay('file://' + path.split('/').map(encodeURIComponent).join('/'));
  }

  // Data properties only: do not invoke a host getter, traverse a component store,
  // or borrow a parent row's metadata when a recycled/unknown row has none.
  function ownData(obj, key) {
    return obj && Object.getOwnPropertyDescriptor(obj, key)?.value;
  }

  // Live Antigravity HostRoot sits ~276-350 Fibers above chat/tree nodes.
  const FIBER_ROOT_CAP = 1024;

  function committedFiber(row) {
    if (!row) return null;
    const key = Object.keys(row).find(k => k.startsWith('__reactFiber$'));
    const fiber = key && ownData(row, key);
    if (!fiber) return null;
    // A recycled or bailed-out host node can still point at an old Fiber whose
    // .return chain shares the committed HostRoot. Verify parent.child linkage
    // whenever child pointers exist so detached branches fail immediately.
    const committed = (start, requireRoot) => {
      if (ownData(start, 'stateNode') !== row) return false;
      for (let f = start, d = 0; f && d < FIBER_ROOT_CAP; d++) {
        if (ownData(f, 'tag') === 3) return ownData(ownData(f, 'stateNode'), 'current') === f;
        const parent = ownData(f, 'return');
        if (!parent) return !requireRoot;
        const firstChild = ownData(parent, 'child');
        if (firstChild !== undefined) {
          let linked = false;
          for (let s = firstChild, h = 0; s && h < 4096; s = ownData(s, 'sibling'), h++) {
            if (s === f) { linked = true; break; }
          }
          if (!linked) return false;
        }
        f = parent;
      }
      return false;
    };
    const alt = ownData(fiber, 'alternate');
    if (!alt) return committed(fiber, false) ? fiber : null;
    const first = committed(fiber, true), second = committed(alt, true);
    if (first === second) return null;
    return second ? alt : fiber;
  }

  function rowFiberData(row, read, hostParent = null, maxSteps = 8) {
    let fiber = committedFiber(row);
    for (let i = 0; fiber && i < maxSteps; i++, fiber = ownData(fiber, 'return')) {
      const host = ownData(fiber, 'stateNode');
      if (i && (typeof ownData(fiber, 'type') === 'string' || host?.nodeType === 1) && !(hostParent && host === hostParent)) break;
      const found = read(ownData(fiber, 'memoizedProps'));
      if (found) return found;
    }
    return null;
  }

  function chatFileInfo(el, view) {
    if (!view) return null;
    // Live mentions: <bdi.context-scope-mention><button data-uri="file:///...">.
    const uriEl = el.closest('[data-uri]');
    const fromUri = uriEl && decodeLocalFileUriForDisplay(uriEl.getAttribute('data-uri'));
    if (fromUri) return fromUri;
    const anchor = el.closest('a[href]');
    if (anchor) return decodeLocalFileUriForDisplay(anchor.getAttribute('href'));
    const pill = el.closest('bdi.context-scope-mention, [data-quotable-inline="true"], .context-scope-mention, [role="link"], [data-href], [data-uri]');
    if (!pill) return null;
    const fromProps = p => decodeLocalFileUriForDisplay(ownData(p, 'href') || ownData(p, 'data-uri') ||
      ownData(ownData(ownData(p, 'node'), 'properties'), 'href'));
    const parent = pill.parentElement;
    const mentionWrap = pill.tagName === 'BUTTON' && parent?.tagName === 'BDI' && parent.classList.contains('context-scope-mention');
    const wrapper = parent && parent !== view && parent.children.length === 1 && (parent.tagName === 'SPAN' || mentionWrap) ? parent : null;
    const attr = pill.getAttribute('data-uri') || pill.getAttribute('data-href') || pill.querySelector?.('[data-uri]')?.getAttribute('data-uri');
    return decodeLocalFileUriForDisplay(attr) || rowFiberData(pill, fromProps, wrapper) || rowFiberData(wrapper, fromProps);
  }

  // Live /customizations/installed: GJd(plugins) -> O3(key=path|name, name, action=<W3 .../>)
  // -> div[data-testid="customization-card"]. Read committed own data props only.
  function customizationPluginInfo(card) {
    let fiber = committedFiber(card);
    let o3 = null, o3Key = null, plugins = null;
    for (let i = 0; fiber && i < 12 && !plugins; i++, fiber = ownData(fiber, 'return')) {
      const p = ownData(fiber, 'memoizedProps');
      if (!p || typeof p !== 'object') continue;
      const list = ownData(p, 'plugins');
      if (o3 && Array.isArray(list)) { plugins = list; break; }
      const action = ownData(p, 'action');
      const name = ownData(p, 'name');
      if (typeof name !== 'string' || !action || typeof action !== 'object') continue;
      if (!o3) o3 = p;
      else if (name !== ownData(o3, 'name')) return null;
      const key = ownData(fiber, 'key');
      if (o3Key == null && typeof key === 'string' && key) o3Key = key;
    }
    if (!o3 || !plugins) return null;
    const o3Name = ownData(o3, 'name');
    const cardName = card.getAttribute('data-card-name');
    if (cardName != null && cardName !== o3Name) return null;
    let matches = o3Key ? plugins.filter(x => ownData(x, 'path') === o3Key || ownData(x, 'name') === o3Key) : [];
    if (!matches.length) matches = plugins.filter(x => ownData(x, 'displayName') === o3Name || ownData(x, 'name') === o3Name);
    if (matches.length !== 1) return null;
    const x = matches[0];
    const file = localPathInfo(ownData(x, 'path') || ownData(x, 'installPath'));
    if (!file) return null;
    const actionProps = ownData(ownData(o3, 'action'), 'props');
    const isDisabled = Boolean(ownData(actionProps, 'pluginDisabled') ?? ownData(x, 'disabled'));
    const onToggle = ownData(actionProps, 'onToggle');
    const busy = Boolean(ownData(actionProps, 'disabled')) || Boolean(ownData(x, 'forceDisabled'));
    return { ...file, source: 'plugin', target: card, enabled: !isDisabled, onToggle: typeof onToggle === 'function' && !busy ? onToggle : null };
  }

  function pluginInfo(el) {
    const liveCard = el.closest('[data-testid="customization-card"]');
    if (liveCard) {
      return liveCard.closest('[data-testid="customizations-installed-plugins"], [data-testid="customizations-installed"]') ?
        customizationPluginInfo(liveCard) : null;
    }
    const card = el.closest('[data-testid="installed-plugin-card"]');
    const view = card?.closest('[data-testid="plugins-view"], main');
    if (!view?.querySelector('nav[data-testid="plugins-tabs"]')) return null;
    const plugin = rowFiberData(card, p => ownData(p, 'plugin'));
    if (ownData(plugin, 'installed') !== true) return null;
    const file = localPathInfo(ownData(plugin, 'installPath'));
    const controls = card.querySelectorAll('button[data-testid="plugin-enabled"][role="switch"]');
    if (!file || controls.length !== 1) return null;
    const control = controls[0];
    const state = control.getAttribute('aria-checked');
    if (!['true', 'false'].includes(state) || control.disabled || control.getAttribute('aria-disabled') === 'true') return null;
    return { ...file, source: 'plugin', target: card, control, enabled: state === 'true' };
  }

  function isLoopbackConversationRoute() {
    if (typeof location !== 'object' || !location) return true;
    const proto = String(location.protocol || '');
    const host = String(location.hostname || '').toLowerCase();
    const isLoopbackHttp = /^https?:$/i.test(proto) && (host === '127.0.0.1' || host === 'localhost' || host === '[::1]');
    if (!isLoopbackHttp) return true;
    return /^\/c\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$/i.test(String(location.pathname || ''));
  }

  function treeInfo(el) {
    if (!isLoopbackConversationRoute()) return null;
    const row = el.closest('[role="treeitem"]');
    const tree = row?.closest('[role="tree"]');
    if (!tree?.closest('[data-aux-pane-open="true"]')) return null;
    const file = rowFiberData(row, p => {
      // Live Vbd memo row: entry { uri, fileType: 1 file | 2 directory }.
      const entry = ownData(p, 'entry');
      const fileType = ownData(entry, 'fileType');
      if (entry && (fileType === 1 || fileType === 2)) {
        const info = localPathInfo(ownData(entry, 'uri') || ownData(entry, 'path'));
        return info && { ...info, isDirectory: fileType === 2 };
      }
      const node = ownData(p, 'node') || ownData(p, 'item');
      const nodeType = ownData(node, 'type');
      if (!['file', 'directory', 'folder'].includes(nodeType)) return null;
      const info = localPathInfo(ownData(node, 'uri') || ownData(node, 'path'));
      return info && { ...info, isDirectory: nodeType === 'directory' || nodeType === 'folder' };
    });
    return file && { ...file, source: 'tree', target: row };
  }

  const MEDIA_SCROLL_SEL = '[data-testid="user-message-media-scroll"]';
  const MESSAGE_SEL = '[data-testid="agent-response"], [data-testid="user-message-bubble"], [data-testid="user-message-content"], ' + MEDIA_SCROLL_SEL;

  // The live uploaded-media thumbnail is a preview <button> wrapping exactly one <img>.
  function mediaThumbImage(btn) {
    if (!btn?.closest(MEDIA_SCROLL_SEL)) return null;
    const imgs = btn.querySelectorAll('img');
    return imgs.length === 1 && imgs[0].getAttribute('data-testid') !== 'user-message-video-preview' ? imgs[0] : null;
  }

  function imageMediaFile(img) {
    const mediaScroll = img.closest(MEDIA_SCROLL_SEL);
    if (!mediaScroll) return null;
    let fiber = committedFiber(img);
    for (let i = 0; fiber && i < 12; i++, fiber = ownData(fiber, 'return')) {
      const host = ownData(fiber, 'stateNode');
      const isDomHost = Boolean(host && (typeof Element === 'function' ? host instanceof Element : ownData(host, 'nodeType') === 1));
      if (i && isDomHost) {
        const testId = host.getAttribute?.('data-testid');
        if (host === mediaScroll || !nodeContains(host, img) ||
            testId === 'user-message-media-scroll' || testId === 'agent-response' ||
            testId === 'user-message-bubble' || testId === 'user-message-content' ||
            testId === 'conversation-view') break;
      }
      const props = ownData(fiber, 'memoizedProps');
      const mediaUri = ownData(ownData(props, 'mediaItem'), 'uri') || ownData(ownData(props, 'media'), 'uri');
      const file = localPathInfo(mediaUri);
      if (file) return file;
    }
    return null;
  }

  function imageInfo(img, view) {
    if (!view || !img.closest(MESSAGE_SEL) || img.getAttribute('data-testid') === 'user-message-video-preview' ||
        img.closest('.context-scope-mention, [data-uri], [role="toolbar"], [data-testid="cascade-system-message-toolbar"]')) return null;
    const btn = img.closest('button, [role="button"]');
    if (btn && mediaThumbImage(btn) !== img) return null;
    const src = img.currentSrc || img.src;
    if (typeof src !== 'string' || /\/symbols-icons\//i.test(src) || /\/symbols-icons\//i.test(img.getAttribute('src') || '') ||
        !/^(?:https?:\/\/|file:\/\/|blob:|data:image\/(?:png|jpeg|webp|gif|avif);base64,)/i.test(src)) return null;
    const file = /^file:/i.test(src) ? decodeLocalFileUriForDisplay(src) : imageMediaFile(img);
    if (/^file:/i.test(src) && !file) return null;
    // Never insert a data/blob URL, signed query string or credentials in a draft.
    const alt = String(img.alt || '').slice(0, 160).replace(/[\x00-\x1f\x7f]/g, ' ').trim();
    const baseName = file?.baseName || alt || uiText(getLang()).fileMenuImage || 'Image';
    let reference;
    let linkUrl = null;
    if (file) reference = '@' + file.fullPath;
    else if (/^https?:/i.test(src)) {
      let url;
      try { url = new URL(src); } catch { return null; }
      const clean = url.origin + url.pathname;
      if (clean.length <= 2048) {
        reference = clean;
        if (url.protocol === 'https:' && url.origin !== 'null') linkUrl = clean;
      }
    }
    if (!reference) {
      const ordinal = Array.from(view.querySelectorAll('img')).filter(el => el.closest(MESSAGE_SEL)).indexOf(img) + 1;
      reference = '[' + (uiText(getLang()).fileMenuImage || 'Image') + (ordinal > 0 ? ' ' + ordinal : '') + (alt ? ': ' + alt : '') + ']';
    }
    return {
      source: 'image',
      target: img,
      view,
      src,
      baseName,
      reference,
      ...(file ? { uri: file.uri, cleanUri: file.cleanUri, fullPath: file.fullPath, dirName: file.dirName } : {}),
      ...(linkUrl ? { linkUrl } : {}),
    };
  }

  function getContextInfo(el) {
    if (!el?.closest || isOwnPluginNode(el) || el.closest('[contenteditable="true"], textarea, input, [data-testid="agent-input-box"], [hidden], [inert], [aria-hidden="true"]')) return null;
    const view = el.closest('[data-testid="conversation-view"]');
    if (view) {
      if (el.tagName === 'IMG') {
        const image = menuEnabled('image') ? imageInfo(el, view) : null;
        // A file-type icon inside a live mention pill belongs to the file link.
        if (image || !el.closest('.context-scope-mention, [data-uri]')) return image;
      }
      const thumb = menuEnabled('image') && el.tagName === 'BUTTON' ? mediaThumbImage(el) : null;
      if (thumb) return imageInfo(thumb, view);
      const file = menuEnabled('chat') && chatFileInfo(el, view);
      return file && { ...file, source: 'chat', target: el, view };
    }
    return (menuEnabled('plugin') && pluginInfo(el)) || (menuEnabled('tree') && treeInfo(el)) || null;
  }

  function getQuoteEditor(info) {
    const scope = info.view || document;
    const editors = Array.from(scope.querySelectorAll?.('[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"]') || []).filter(ed => {
      const view = ed.closest('[data-testid="conversation-view"]');
      return view && (!info.view || info.view === view) &&
        ed.closest('[data-testid="subagent-tab-conversation"]') === (info.view ? info.target.closest('[data-testid="subagent-tab-conversation"]') : null) &&
        !ed.closest('[aria-hidden="true"], [hidden], [inert], fieldset[disabled]') && ed.getClientRects().length &&
        ed.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false;
    });
    return editors.length === 1 ? editors[0] : null;
  }

  function quoteScopePayload(info) {
    const absoluteUri = info?.cleanUri;
    if (absoluteUri) {
      if (info.isDirectory) return JSON.stringify({ directory: { absoluteUri } });
      if (Number.isInteger(info.startLine) && Number.isInteger(info.endLine) && info.startLine > 0 && info.endLine >= info.startLine) {
        return JSON.stringify({ fileLineRange: { absoluteUri, startLine: info.startLine, endLine: info.endLine } });
      }
      return JSON.stringify({ file: { absoluteUri } });
    }
    if (info?.linkUrl) return JSON.stringify({ link: { url: info.linkUrl } });
    return null;
  }

  function quoteToComposer(info, expectedEditor) {
    const ed = getQuoteEditor(info);
    const lex = ed?.__lexicalEditor;
    if (!ed || ed !== expectedEditor || !ed.isConnected || ed._agCsComposing || !lex?.update || lex.isComposing?.() || lex.isEditable?.() === false) return false;
    // Lexical's own end selection preserves nodes, marks and chips. Never mutate
    // DOM, replace a selection, use global composer fallbacks, or send a message.
    let inserted = false;
    lex.update(() => {
      const root = lex._pendingEditorState?._nodeMap?.get('root');
      const selection = root?.selectEnd?.();
      if (typeof selection?.insertText !== 'function') return;
      const text = root.getTextContent?.();
      const prefix = text && !/\s$/.test(text) ? ' ' : '';
      const payload = quoteScopePayload(info);
      const MentionKlass = lex._nodes?.get?.('contextScopeItemMention')?.klass;
      let prefixInserted = false;
      if (payload && typeof MentionKlass?.importJSON === 'function' && typeof selection.insertNodes === 'function') {
        try {
          const node = MentionKlass.importJSON({ data: { data: payload } });
          if (node) {
            if (prefix) {
              selection.insertText(prefix);
              prefixInserted = true;
            }
            selection.insertNodes([node]);
            inserted = true;
          }
        } catch {}
        if (inserted) {
          try { if (typeof selection.insertText === 'function') selection.insertText(' '); } catch {}
          return;
        }
      }
      if (!inserted) {
        selection.insertText((prefixInserted ? '' : prefix) + (info.reference || '@' + info.fullPath));
        inserted = true;
      }
    }, { discrete: true });
    if (inserted) ed.focus();
    return inserted;
  }

  async function copyPathToClipboard(info) {
    const ui = uiText(getLang());
    const { source, fullPath } = info;
    const epoch = menuEpoch[source];
    let copied = false;
    try {
      await navigator.clipboard.writeText(fullPath);
      copied = true;
    } catch {}
    if (!menuEnabled(source) || epoch !== menuEpoch[source]) return;
    if (!copied && document.body) {
      const ta = document.createElement('textarea');
      const focused = document.activeElement;
      const selection = document.getSelection?.();
      const ranges = Array.from({ length: selection?.rangeCount || 0 }, (_, i) => selection.getRangeAt(i).cloneRange());
      try {
        ta.value = fullPath;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
      } finally {
        ta.remove();
        focused?.focus?.({ preventScroll: true });
        if (selection && ranges.length) {
          selection.removeAllRanges();
          for (const range of ranges) selection.addRange(range);
        }
      }
    }
    showFileLinkToast(source, copied ? ui.fileMenuCopied : ui.fileMenuCopyFailed, !copied);
  }

  function imageAction(info, mode) {
    const img = info.target;
    const { naturalWidth: w, naturalHeight: h } = img;
    if (!img.complete || !Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || w > 8192 || h > 8192 || w * h > 16777216) throw Error();
    if (mode === 'copy' && (!navigator.clipboard?.write || typeof ClipboardItem !== 'function')) throw Error();
    const epoch = menuEpoch.image;
    const live = () => menuEnabled('image') && menuEpoch.image === epoch && img.isConnected && (img.currentSrc || img.src) === info.src;
    // Draw the already displayed bitmap only. No fetch, refetch, upload, proxy,
    // or origin bypass: a tainted canvas fails as it does in the native browser.
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0);
    const blob = new Promise((resolve, reject) => canvas.toBlob(value => {
      if (value?.type === 'image/png' && live()) resolve(value);
      else reject(Error());
    }, 'image/png'));
    if (mode === 'copy') {
      // Call write inside the trusted click, even where PNG serialization is async.
      blob.catch(() => {});
      return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(() => {
        if (live()) showFileLinkToast('image', uiText(getLang()).fileMenuPngCopied || 'PNG copied');
      });
    }
    return blob.then(value => {
      if (!live()) return;
      const url = URL.createObjectURL(value);
      downloadUrls.set(url, setTimeout(() => releaseDownload(url), 30000));
      const a = document.createElement('a');
      a.href = url;
      a.download = (info.baseName.replace(/\.[^.]{1,6}$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100) || 'image') + '.png';
      a.click();
    });
  }

  const FILE_TOOLS = new Map([
    ['vscode', 'VS Code'], ['cursor', 'Cursor'], ['antigravity', 'Antigravity'], ['notepad-plus-plus', 'Notepad++'],
    ['windows-terminal', 'Windows Terminal'], ['powershell', 'PowerShell'], ['terminal', 'Terminal'],
    ['finder', 'Finder'], ['explorer', 'Explorer'], ['file-manager', 'File Manager'],
  ]);
  const ICON_PATHS = {
    file: 'M4 2h5l3 3v9H4z M9 2v4h3',
    folder: 'M2 4h4l2 2h6v7H2z',
    copy: 'M6 6h7v8H6z M3 11V3h7',
    quote: 'M3 4h4v5l-3 3 M10 4h4v5l-3 3',
    png: 'M2 3h12v10H2z M3 11l4-4 3 3 2-2 2 2 M11 5h.01',
    save: 'M8 2v8 M5 7l3 3 3-3 M3 11v3h10v-3',
    openWith: 'M9 3h4v4 M13 3L7 9 M7 4H3v9h9v-4',
    toggle: 'M8 2v6 M4 4a5.5 5.5 0 1 0 8 0',
    chevron: 'M6 4l4 4-4 4',
  };

  function fileIcon(key) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    for (const [k, v] of Object.entries({ class: 'ag-cs-file-menu-ico', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
      'stroke-width': '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICON_PATHS[key]);
    svg.appendChild(path);
    return svg;
  }

  function handleFileMenuResult(result) {
    const id = result?.requestId;
    const pending = pendingFileActions.get(id);
    if (!pending || (result.mode && result.mode !== pending.mode)) return;
    pendingFileActions.delete(id);
    clearTimeout(pending.timer);
    const { source, mode } = pending;
    if (!menuEnabled(source)) return;
    if (mode === 'list-tools') {
      if (openFileMenu === pending.menu) pending.onTools(result);
      return;
    }
    const ui = uiText(getLang());
    const ok = result.ok === true;
    const label = !ok
      ? (result.reason === 'unsupported-platform'
        ? ui.fileMenuUnsupported || 'Not supported on this platform'
        : result.reason === 'path-not-allowed'
          ? ui.fileMenuPathNotAllowed || 'Only workspace paths are allowed for this action'
          : result.reason === 'not-found'
            ? ui.fileMenuPathNotFound || 'File or folder not found'
            : ui.fileMenuActionFailed || 'File action failed')
      : mode === 'copy-file' ? ui.fileMenuFileCopied || 'File copied' : mode === 'reveal' || mode === 'open-plugin' ? ui.fileMenuRevealed || 'Shown in folder' : ui.fileMenuOpened || 'File opened';
    showFileLinkToast(source, label, !ok);
  }

  function requestFileAction(info, mode, toolId, onTools) {
    const send = window[runtime.cfg.binding];
    const requestId = 'file-' + Date.now() + '-' + (++nextFileActionId);
    if (pendingFileActions.size >= 32 || typeof send !== 'function') {
      if (onTools) onTools({ ok: false });
      else showFileLinkToast(info.source, uiText(getLang()).fileMenuActionUnavailable || 'File action unavailable', true);
      return;
    }
    const timer = setTimeout(() => handleFileMenuResult({ requestId, ok: false }), 15000);
    pendingFileActions.set(requestId, { mode, source: info.source, timer, menu: onTools && openFileMenu, onTools });
    try {
      send(JSON.stringify({ action: 'fileLinkAction', source: info.source, mode, uri: info.uri, requestId, ...(toolId ? { toolId } : {}) }));
    } catch {
      handleFileMenuResult({ requestId, ok: false });
    }
  }

  function openFileLinkContextMenu(info, clientX, clientY) {
    closeFileLinkMenu();
    const ui = uiText(getLang());
    const { source } = info;
    const epoch = menuEpoch[source];
    const page = window.location?.href;
    const conversation = info.view?.getAttribute('data-cascade-id');
    const menu = document.createElement('div');
    menu.menuSource = source;
    menu.className = FILE_MENU_CLS;
    menu.setAttribute('data-ag-no-i18n', '1');
    menu.setAttribute('role', 'menu');
    const name = document.createElement('div');
    name.className = 'ag-cs-file-menu-head';
    const heading = document.createElement('div');
    heading.className = 'ag-cs-file-menu-name';
    heading.title = info.fullPath || info.baseName;
    heading.textContent = info.baseName;
    name.appendChild(heading);
    if (info.dirName) {
      const dir = document.createElement('div');
      dir.className = 'ag-cs-file-menu-dir';
      dir.title = dir.textContent = info.dirName;
      name.appendChild(dir);
    }
    menu.appendChild(name);

    const fail = () => {
      if (menuEnabled(source) && epoch === menuEpoch[source]) showFileLinkToast(source, ui.fileMenuActionFailed || 'File action failed', true);
    };
    const current = () => {
      if (menu !== openFileMenu || !menuEnabled(source) || info.target.isConnected === false ||
          window.location?.href !== page || info.view?.getAttribute('data-cascade-id') !== conversation) return false;
      const fresh = getContextInfo(info.target);
      return fresh?.source === source && fresh.view === info.view && fresh.uri === info.uri && fresh.src === info.src &&
        fresh.control === info.control && fresh.enabled === info.enabled && fresh.isDirectory === info.isDirectory;
    };
    const button = (parent, label, icon, action, keepOpen = false) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cs-file-menu-item';
      btn.setAttribute('role', 'menuitem');
      btn.appendChild(fileIcon(icon));
      const span = document.createElement('span');
      span.textContent = label;
      btn.appendChild(span);
      btn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.isTrusted !== true) return;
        try {
          if (!current()) { closeFileLinkMenu(); return; }
          if (!keepOpen) closeFileLinkMenu();
          Promise.resolve(action()).catch(fail);
        } catch { fail(); }
      });
      parent.appendChild(btn);
      return btn;
    };
    const editor = source === 'plugin' ? null : getQuoteEditor(info);
    const quote = () => button(menu, ui.fileMenuQuote || 'Quote to Input', 'quote', () => {
      if (!quoteToComposer(info, editor)) showFileLinkToast(source, ui.fileMenuQuoteFailed || 'No editable composer available', true);
    });
    const copyPath = () => button(menu, ui.fileMenuCopyPath || 'Copy Full Path', 'copy', () => copyPathToClipboard(info));
    if (source === 'image') {
      quote();
      button(menu, ui.fileMenuCopyPng || 'Copy PNG', 'png', () => imageAction(info, 'copy'));
      button(menu, ui.fileMenuSaveAs || 'Save As', 'save', () => imageAction(info, 'save'));
    } else if (source === 'plugin') {
      button(menu, ui.fileMenuOpenPlugin || 'Open Plugin Folder', 'folder', () => requestFileAction(info, 'open-plugin'));
      copyPath();
      const toggleLabel = info.enabled ? ui.fileMenuDisable || 'Disable' : ui.fileMenuEnable || 'Enable';
      if (typeof info.onToggle === 'function') {
        // Use the freshly committed host callback; current() already confirmed the same state.
        button(menu, toggleLabel, 'toggle', () => {
          const fresh = getContextInfo(info.target);
          if (typeof fresh?.onToggle !== 'function' || fresh.enabled !== info.enabled) throw Error();
          fresh.onToggle(!info.enabled);
        });
      } else if (info.control) button(menu, toggleLabel, 'toggle', () => info.control.click());
    } else {
      if (source === 'chat') button(menu, ui.fileMenuOpen || 'Open file', 'file', () => requestFileAction(info, 'open'));
      button(menu, ui.fileMenuReveal || 'Show in folder', 'folder', () => requestFileAction(info, 'reveal'));
      copyPath();
      const holder = document.createElement('div');
      holder.className = 'ag-cs-file-menu-branch';
      menu.appendChild(holder);
      let sub;
      const openTools = () => {
        if (sub || !current()) return;
        sub = document.createElement('div');
        sub.className = 'ag-cs-file-menu ag-cs-file-submenu';
        sub.setAttribute('role', 'menu');
        holder.appendChild(sub);
        trigger.setAttribute('aria-expanded', 'true');
        const status = document.createElement('div');
        status.className = 'ag-cs-file-menu-head';
        status.textContent = ui.fileMenuLoading || 'Looking for apps…';
        sub.appendChild(status);
        status.setAttribute('role', 'status');
        const place = () => {
          const r = holder.getBoundingClientRect();
          const maxX = window.innerWidth - sub.offsetWidth - 8;
          const x = r.right <= maxX ? r.right : Math.max(8, Math.min(maxX, r.left - sub.offsetWidth));
          sub.style.left = (x - r.left) + 'px';
          sub.style.top = (Math.max(8, Math.min(r.top, window.innerHeight - sub.offsetHeight - 8)) - r.top) + 'px';
        };
        place();
        requestFileAction(info, 'list-tools', null, res => {
          if (!current()) { closeFileLinkMenu(); return; }
          const ids = new Set((res.ok === true && Array.isArray(res.tools) ? res.tools : []).slice(0, 32).map(t => t?.id).filter(id => FILE_TOOLS.has(id)));
          if (ids.size) status.remove();
          else status.textContent = res.ok ? ui.fileMenuNoTools || 'No supported apps found' : ui.fileMenuActionUnavailable || 'File action unavailable';
          for (const id of ids) button(sub, FILE_TOOLS.get(id), 'openWith', () => requestFileAction(info, 'open-with', id));
          place();
        });
      };
      const trigger = button(holder, ui.fileMenuOpenWith || 'Open With', 'openWith', openTools, true);
      trigger.setAttribute('aria-haspopup', 'menu');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.appendChild(fileIcon('chevron'));
      trigger.addEventListener('pointerenter', ev => { if (ev.isTrusted === true) openTools(); });
      trigger.addEventListener('keydown', ev => {
        if (ev.isTrusted !== true || ev.key !== 'ArrowRight') return;
        ev.preventDefault();
        openTools();
        sub?.querySelector('button')?.focus();
      });
      button(menu, ui.fileMenuCopyFile || 'Copy File Object', 'copy', () => requestFileAction(info, 'copy-file'));
      quote();
    }
    menu.addEventListener('contextmenu', ev => { ev.preventDefault(); ev.stopPropagation(); });
    menu.addEventListener('keydown', ev => {
      if (ev.isTrusted !== true || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].includes(ev.key)) return;
      const group = ev.target.closest('[role="menu"]');
      if (!group) return;
      if (ev.key === 'ArrowLeft') {
        if (group === menu) return;
        group.parentElement.querySelector('[aria-haspopup="menu"]')?.focus();
      } else {
        const items = Array.from(group.querySelectorAll('button')).filter(b => b.closest('[role="menu"]') === group);
        if (!items.length) return;
        const i = items.indexOf(ev.target);
        const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? items.length - 1 :
          (i + items.length + (ev.key === 'ArrowDown' ? 1 : -1)) % items.length;
        items[next].focus();
      }
      ev.preventDefault();
      ev.stopPropagation();
    });
    document.body.appendChild(menu);
    openFileMenu = menu;
    const rect = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min((window.innerWidth || 1024) - rect.width - 8, clientX)) + 'px';
    menu.style.top = Math.max(8, Math.min((window.innerHeight || 768) - rect.height - 8, clientY)) + 'px';
    menu.querySelector('button')?.focus?.({ preventScroll: true });
  }

  function onDocContextMenu(ev) {
    if (runtime.destroyed || ev.isTrusted !== true || !document.body || (openFileMenu && nodeContains(openFileMenu, ev.target))) return;
    let info;
    try {
      const el = ev.target?.nodeType === 1 ? ev.target : ev.target?.parentElement;
      info = getContextInfo(el);
      if (info) openFileLinkContextMenu(info, ev.clientX, ev.clientY);
    } catch { info = null; }
    if (!info) { closeFileLinkMenu(); return; }
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation?.();
  }

  function isOwnPluginNode(target) {
    const el = target && target.closest ? target : target?.parentElement;
    if (!el || !el.closest) return false;
    return Boolean(
      el.closest(
        '.ag-cs-sidebar-extensions, .ag-cs-pinned-dock, .ag-cs-dock-toolbar-btn, .ag-cs-toolbar-pin-group, .ag-cs-toolbar-pin-btn, .ag-cs-menu-pin-btn, .ag-cs-home-panel-seat, .ag-cs-ripple-host, .ag-cs-crab, .ag-cs-working-dots, .ag-cs-inline-stats, .ag-cs-periodic-trigger, .ag-cs-orch-switch, .ag-cs-effort-switch, .ag-cs-ps-backdrop, .ag-cs-ps-drawer, .ag-cs-context-ring, .ag-cs-um-ctx-proxy, .ag-cs-native-compact, .ag-cs-compact-pill, .ag-cs-ctx-popover, .ag-cs-quota-floating-tip, .ag-cs-effort-popover, .ag-cs-smooth-caret, .ag-cs-compact-hint, .ag-cs-compact-plan-card, .ag-cs-turn-bar, .ag-cs-hud-top-bar, .ag-cs-hud-bottom-bar, .ag-cs-hud-footer-chip, .ag-cs-page-translate-btn, .ag-cs-thought-tr-bar, .ag-cs-thought-tr-btn, .ag-cs-thought-tr-box, .ag-cs-quota-retry-wrap, .ag-cs-quota-chat-card, .ag-cs-file-menu, .ag-cs-file-toast, .ag-cs-branch-recovery, .ag-cs-branch-edit, .ag-cs-fork-btn, .ag-cs-fork-toast, .ag-cs-smart-rename-item, .ag-cs-smart-rename-toast, .ag-cs-script-chat-card, #' +
          SETTINGS_SEC_ID +
          ', #ag-claude-studio-css, #ag-claude-style-css'
      )
    );
  }

  // ── Message-level Conversation Fork ─────────────────────────────────────
  const FORK_BTN_CLS = 'ag-cs-fork-btn';
  const FORK_TOAST_CLS = 'ag-cs-fork-toast';
  let forkInFlight = false;
  let forkRequestGen = 0;
  let forkToastEl = null;
  let forkToastTimer = null;
  const forkBtnTargetMap = new WeakMap();
  const knownForkIds = new Set();
  const renamedForkIds = new Set();
  let forkLineageSeeded = false;

  function clearForkToast() {
    if (forkToastTimer !== null) {
      clearTimeout(forkToastTimer);
      forkToastTimer = null;
    }
    if (forkToastEl) {
      try {
        forkToastEl.remove();
      } catch {}
      forkToastEl = null;
    }
  }

  function showForkToast(message, isError = false, durationMs = 2600) {
    clearForkToast();
    if (!message || !document.body) return;
    const el = document.createElement('div');
    el.className = FORK_TOAST_CLS + (isError ? ' is-error' : '');
    el.setAttribute('data-ag-no-i18n', '1');
    el.setAttribute('role', 'status');
    el.textContent = String(message);
    document.body.appendChild(el);
    forkToastEl = el;
    forkToastTimer = setTimeout(() => {
      clearForkToast();
    }, durationMs);
  }

  function removeAllForkButtons(scope = document) {
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    scope.querySelectorAll('.' + FORK_BTN_CLS).forEach((el) => {
      try {
        el.remove();
      } catch {}
    });
  }

  function clearForkedSidebarRows(scope = document) {
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    scope.querySelectorAll('[data-ag-cs-forked]').forEach((el) => {
      try {
        el.removeAttribute('data-ag-cs-forked');
      } catch {}
    });
    scope.querySelectorAll('[data-ag-cs-forked-title]').forEach((el) => {
      try {
        el.removeAttribute('data-ag-cs-forked-title');
      } catch {}
    });
    scope.querySelectorAll('[data-ag-cs-fork-tip-owned="1"]').forEach((el) => {
      try {
        el.removeAttribute('title');
        el.removeAttribute('data-ag-cs-fork-tip-owned');
      } catch {}
    });
  }

  function autoRenameNewForks(storeState, lineage) {
    if (runtime.destroyed || runtime.cfg.conversationFork === false || !forkCore || !storeState) return;
    if (typeof forkCore.findNewForksToRename !== 'function') return;

    const allSummaries =
      typeof forkCore.collectAllSummariesFromStoreState === 'function'
        ? forkCore.collectAllSummariesFromStoreState(storeState)
        : {};
    if (Object.keys(allSummaries).length === 0) return;

    if (!forkLineageSeeded) {
      for (const cid of lineage.keys()) knownForkIds.add(cid);
      forkLineageSeeded = true;
      return;
    }

    const candidates = forkCore.findNewForksToRename({
      storeState,
      knownForkIds,
      renamedForkIds,
    });
    for (const cid of lineage.keys()) knownForkIds.add(cid);
    if (!candidates.length) return;

    const ctx = forkCore.inspectHostForkContext(null, document, window, { needRouter: false });
    const svc = ctx?.svc || runtime.cachedSvc;
    if (!svc || typeof svc.updateConversationAnnotations !== 'function') return;

    for (let i = 0; i < candidates.length; i += 1) {
      const item = candidates[i];
      if (!item || !item.cascadeId || renamedForkIds.has(item.cascadeId)) continue;
      renamedForkIds.add(item.cascadeId);
      forkCore
        .renameForkedConversation({
          svc,
          newCascadeId: item.cascadeId,
          sourceTitle: item.sourceTitle,
          existingTitles: item.existingTitles,
        })
        .then((res) => {
          if (res?.ok && !runtime.destroyed && runtime.cfg.conversationFork !== false) {
            syncForkedSidebarRows();
          }
        })
        .catch(() => {});
    }
  }

  function syncForkedSidebarRows() {
    if (runtime.destroyed || runtime.cfg.conversationFork === false || !forkCore) {
      clearForkedSidebarRows(document);
      return;
    }

    const store = findHostReduxStore();
    let storeState = null;
    try {
      storeState = store && typeof store.getState === 'function' ? store.getState() : null;
    } catch {}
    if (!storeState) return;

    const lineage = forkCore.extractForkLineageMap(storeState);
    autoRenameNewForks(storeState, lineage);

    const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"][data-cascade-id]');
    if (!rows || rows.length === 0) return;
    const ui = uiText(getLang());

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (!row) continue;
      const cid = String(row.getAttribute('data-cascade-id') || '').trim();
      const info = cid ? lineage.get(cid) : null;
      const titleSpan = row.querySelector?.('span.truncate') || null;
      const titleWrap = titleSpan?.parentElement || null;
      const tipTarget = row.querySelector?.('a[href]') || row;

      if (info) {
        if (row.getAttribute('data-ag-cs-forked') !== '1') {
          row.setAttribute('data-ag-cs-forked', '1');
        }
        if (titleWrap && titleWrap.getAttribute('data-ag-cs-forked-title') !== '1') {
          titleWrap.setAttribute('data-ag-cs-forked-title', '1');
        }
        if (tipTarget) {
          const tip = forkCore.formatForkParentTooltip(info.parentTitle, ui);
          const hasNativeForeignTitle =
            tipTarget.hasAttribute?.('title') && tipTarget.getAttribute?.('data-ag-cs-fork-tip-owned') !== '1';
          if (!hasNativeForeignTitle) {
            if (tipTarget.getAttribute('data-ag-cs-fork-tip-owned') !== '1') {
              tipTarget.setAttribute('data-ag-cs-fork-tip-owned', '1');
            }
            if (tipTarget.getAttribute('title') !== tip) {
              tipTarget.setAttribute('title', tip);
            }
          }
        }
      } else {
        if (row.hasAttribute('data-ag-cs-forked')) {
          row.removeAttribute('data-ag-cs-forked');
        }
        if (titleWrap && titleWrap.hasAttribute('data-ag-cs-forked-title')) {
          titleWrap.removeAttribute('data-ag-cs-forked-title');
        }
        row.querySelectorAll?.('[data-ag-cs-forked-title]').forEach((el) => {
          try {
            el.removeAttribute('data-ag-cs-forked-title');
          } catch {}
        });
        if (tipTarget && tipTarget.getAttribute?.('data-ag-cs-fork-tip-owned') === '1') {
          tipTarget.removeAttribute('title');
          tipTarget.removeAttribute('data-ag-cs-fork-tip-owned');
        }
      }
    }
  }

  function teardownConversationFork() {
    forkRequestGen += 1;
    forkInFlight = false;
    forkLineageSeeded = false;
    knownForkIds.clear();
    renamedForkIds.clear();
    clearForkToast();
    removeAllForkButtons(document);
    clearForkedSidebarRows(document);
  }

  function readFiberLatestStatus(el) {
    if (!el || typeof el !== 'object') return 'unknown';
    let key = '';
    try {
      const keys = Object.keys(el);
      key =
        keys.find((k) => k.startsWith('__reactFiber$')) ||
        keys.find((k) => k.startsWith('__reactFiber')) ||
        '';
    } catch {
      return 'unknown';
    }
    let f = key ? el[key] : null;
    for (let i = 0; f && i < 60; i += 1, f = f.return) {
      const mp = f.memoizedProps;
      if (!mp || typeof mp !== 'object') continue;
      if (mp.isLatest === true || mp.container?.isLatest === true) return 'latest';
      if (mp.isLatest === false || mp.container?.isLatest === false) return 'historical';
    }
    return 'unknown';
  }

  function isConfirmedLatestCompletedTurn(toolbarEl, respEl) {
    if (!toolbarEl && !respEl) return false;
    if (
      toolbarEl?.closest?.('fieldset[disabled]') ||
      forkCore?.isTurnRunningFromFiber?.(toolbarEl, respEl)
    ) {
      return false;
    }
    const statusFromToolbar = readFiberLatestStatus(toolbarEl);
    const status = statusFromToolbar !== 'unknown' ? statusFromToolbar : readFiberLatestStatus(respEl);
    return status === 'latest';
  }

  function evaluateForkTarget(toolbarEl, respEl, btn, needRouter = true) {
    if (runtime.destroyed || runtime.cfg.conversationFork === false || !forkCore) return { ok: false };
    if (btn && !btn.isConnected) return { ok: false };
    if (toolbarEl && toolbarEl.isConnected === false) return { ok: false };
    if (toolbarEl?.closest?.('[data-testid="subagent-tab-conversation"]')) return { ok: false };

    const btnContainer = btn?.parentElement || null;
    const fs = (toolbarEl || btnContainer)?.closest?.('fieldset');
    const disabledFs = Boolean(
      toolbarEl?.closest?.('fieldset[disabled]') ||
        (fs && (fs.disabled === true || fs.hasAttribute?.('disabled')))
    );
    if (disabledFs || forkCore.isTurnRunningFromFiber(toolbarEl || btn, respEl)) {
      return { ok: false };
    }
    if (
      (btnContainer && forkCore.hasNativeForkButton(btnContainer)) ||
      (toolbarEl && forkCore.hasNativeForkButton(toolbarEl))
    ) {
      return { ok: false };
    }

    const ctx = forkCore.inspectHostForkContext(toolbarEl || btn, document, window, { needRouter });
    const cascadeId =
      ctx.cascadeId ||
      resolveCascadeId(
        toolbarEl?.closest?.('[data-testid="conversation-view"]')?.querySelector?.('[data-testid="agent-input-box"]') ||
          document.querySelector('[data-testid="agent-input-box"]')
      );
    const ok = Boolean(
      !ctx.nativeForkEnabled &&
        !ctx.isBattleConversation &&
        !ctx.isRunning &&
        ctx.forkCapable &&
        ctx.svc &&
        typeof ctx.svc.forkConversation === 'function' &&
        cascadeId
    );
    return { ok, ctx, cascadeId };
  }

  function findResponseElForToolbar(toolbarEl) {
    if (!toolbarEl) return null;
    const direct = toolbarEl.closest?.('[data-testid="agent-response"]');
    if (direct) return direct;
    const fs = toolbarEl.closest?.('fieldset') || toolbarEl;
    let prev = fs.previousElementSibling;
    for (let i = 0; i < 6 && prev; i += 1, prev = prev.previousElementSibling) {
      if (prev.matches?.('[data-testid="agent-response"]')) return prev;
      const nested = prev.querySelector?.('[data-testid="agent-response"]');
      if (nested) return nested;
    }
    const parent = fs.parentElement;
    if (parent && typeof parent.querySelector === 'function') {
      const siblingResp = parent.querySelector('[data-testid="agent-response"]');
      if (siblingResp && !siblingResp.closest?.('[data-testid="subagent-tab-conversation"]')) {
        return siblingResp;
      }
    }
    return null;
  }

  function countNativeButtonsInRow(rowEl) {
    if (!rowEl || typeof rowEl.querySelectorAll !== 'function') return 0;
    const btns = rowEl.querySelectorAll('button');
    let count = 0;
    for (let i = 0; i < btns.length; i += 1) {
      if (btns[i] && !isOwnPluginNode(btns[i])) count += 1;
    }
    return count;
  }

  function findForkButtonHostCandidates() {
    const candidates = [];
    const seenContainers = new Set();
    const toolbars = Array.from(document.querySelectorAll('[data-testid="cascade-system-message-toolbar"]'));

    if (toolbars.length > 0) {
      for (let i = 0; i < toolbars.length; i += 1) {
        const toolbar = toolbars[i];
        if (!toolbar || toolbar.closest?.('[data-testid="subagent-tab-conversation"]')) {
          removeAllForkButtons(toolbar);
          continue;
        }
        const row =
          toolbar.querySelector?.('div.flex.shrink-0.items-center') ||
          toolbar.querySelector?.('.flex.shrink-0.items-center');
        const btnContainer = row && countNativeButtonsInRow(row) >= 1 ? row : null;
        if (!btnContainer || seenContainers.has(btnContainer)) continue;
        seenContainers.add(btnContainer);
        candidates.push({
          toolbarEl: toolbar,
          btnContainer,
          respEl: findResponseElForToolbar(toolbar),
        });
      }
      return candidates;
    }

    const resps = Array.from(document.querySelectorAll('[data-testid="agent-response"]'));
    for (let i = 0; i < resps.length; i += 1) {
      const resp = resps[i];
      if (!resp || resp.closest?.('[data-testid="subagent-tab-conversation"]')) continue;
      const scopes = [resp, resp.parentElement].filter(Boolean);
      for (let s = 0; s < scopes.length; s += 1) {
        const rows = Array.from(
          scopes[s].querySelectorAll?.('div.flex.shrink-0.items-center, .flex.shrink-0.items-center') || []
        );
        for (let r = 0; r < rows.length; r += 1) {
          const row = rows[r];
          if (!row || seenContainers.has(row)) continue;
          if (row.closest?.('[data-testid="subagent-tab-conversation"]')) continue;
          if (countNativeButtonsInRow(row) < 2) continue;
          seenContainers.add(row);
          candidates.push({
            toolbarEl: row.closest?.('[data-testid="cascade-system-message-toolbar"]') || row,
            btnContainer: row,
            respEl: resp,
          });
        }
      }
    }
    return candidates;
  }

  async function handleForkClick(btn, initialToolbarEl, initialRespEl) {
    if (forkInFlight || runtime.destroyed || runtime.cfg.conversationFork === false || !forkCore) return;
    const meta = forkBtnTargetMap.get(btn) || { toolbarEl: initialToolbarEl, respEl: initialRespEl };
    const toolbarEl = meta.toolbarEl || initialToolbarEl;
    const respEl = meta.respEl || initialRespEl;
    const ui = uiText(getLang());

    const preCheck = evaluateForkTarget(toolbarEl, respEl, btn, true);
    if (!preCheck.ok) {
      showForkToast(ui.forkUnavailable || 'Conversation forking is unavailable here', true, 3600);
      return;
    }
    const cascadeId = preCheck.cascadeId;

    const reqGen = ++forkRequestGen;
    forkInFlight = true;
    btn.disabled = true;
    btn.classList.add('is-loading');
    btn.setAttribute('aria-busy', 'true');
    showForkToast(ui.forkCreating || 'Creating forked conversation…', false, 15000);

    try {
      let stepIndex = forkCore.extractStepIndexFromFiber(toolbarEl || btn, respEl, document);
      if (stepIndex < 0 && typeof preCheck.ctx.svc.getCascadeTrajectory === 'function') {
        try {
          const trajRes = await preCheck.ctx.svc.getCascadeTrajectory({ cascadeId });
          if (reqGen !== forkRequestGen || runtime.destroyed || runtime.cfg.conversationFork === false) return;
          stepIndex = forkCore.extractStepIndexFromTrajectory(trajRes, respEl || toolbarEl, document);
        } catch {}
      }
      if (reqGen !== forkRequestGen || runtime.destroyed || runtime.cfg.conversationFork === false) return;

      const postCheck = evaluateForkTarget(toolbarEl, respEl, btn, true);
      if (!postCheck.ok || postCheck.cascadeId !== cascadeId) {
        const abortUi = uiText(getLang());
        showForkToast(abortUi.forkUnavailable || 'Conversation forking is unavailable here', true, 3600);
        return;
      }

      if (stepIndex < 0 && !isConfirmedLatestCompletedTurn(toolbarEl, respEl)) {
        const abortUi = uiText(getLang());
        showForkToast(abortUi.forkUnavailable || 'Conversation forking is unavailable here', true, 3600);
        return;
      }

      const storeForRename = postCheck.ctx.store || preCheck.ctx.store || findHostReduxStore();
      let sourceTitle = '';
      const existingTitles = [];
      try {
        const st = storeForRename && typeof storeForRename.getState === 'function' ? storeForRename.getState() : null;
        const allSummaries = st ? forkCore.collectAllSummariesFromStoreState(st) : {};
        if (allSummaries[cascadeId]) {
          sourceTitle = forkCore.getConversationDisplayTitle(allSummaries[cascadeId]);
        }
        for (const k of Object.keys(allSummaries)) {
          const t = forkCore.getConversationDisplayTitle(allSummaries[k]);
          if (t) existingTitles.push(t);
        }
      } catch {}
      if (!sourceTitle) {
        try {
          const safeCid = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(cascadeId) : cascadeId.replace(/"/g, '\\"');
          const rowSpan = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${safeCid}"] span.truncate`);
          sourceTitle = String(rowSpan?.textContent || '').trim();
        } catch {}
      }

      const payload = forkCore.buildForkPayload(cascadeId, stepIndex, 1);
      const res = await postCheck.ctx.svc.forkConversation(payload);
      if (reqGen !== forkRequestGen || runtime.destroyed || runtime.cfg.conversationFork === false) return;

      const newCascadeId = forkCore.extractNewCascadeId(res);
      if (!newCascadeId) {
        const emptyErr = new Error('The server returned no conversation to fork into.');
        emptyErr.code = 'no_target';
        throw emptyErr;
      }

      knownForkIds.add(newCascadeId);
      renamedForkIds.add(newCascadeId);
      const freshUi = uiText(getLang());
      showForkToast(freshUi.forkCreated || 'Forked conversation created', false, 2600);
      const renamePromise =
        typeof forkCore.renameForkedConversation === 'function'
          ? forkCore
              .renameForkedConversation({
                svc: postCheck.ctx.svc || preCheck.ctx.svc,
                newCascadeId,
                sourceTitle,
                existingTitles,
              })
              .catch(() => ({ ok: false, title: '' }))
          : Promise.resolve({ ok: false, title: '' });
      const navPromise = forkCore.navigateToForkedConversation({
        router: postCheck.ctx.router || preCheck.ctx.router,
        newCascadeId,
        newProjectId: res?.newProjectId || '',
        win: window,
      });
      await Promise.allSettled([navPromise, renamePromise]);
      if (reqGen === forkRequestGen && !runtime.destroyed && runtime.cfg.conversationFork !== false) {
        syncForkedSidebarRows();
      }
    } catch (err) {
      if (reqGen !== forkRequestGen || runtime.destroyed || runtime.cfg.conversationFork === false) return;
      const errUi = uiText(getLang());
      const kind = forkCore.classifyForkError(err);
      const msg =
        kind === 'subagent'
          ? errUi.forkSubagentUnsupported || 'Conversations that invoked subagents cannot be forked yet'
          : errUi.forkFailed || 'Failed to fork conversation';
      showForkToast(msg, true, 4500);
    } finally {
      if (reqGen === forkRequestGen) {
        forkInFlight = false;
        if (btn && btn.isConnected) {
          btn.disabled = false;
          btn.classList.remove('is-loading');
          btn.removeAttribute('aria-busy');
        }
      }
    }
  }

  function syncConversationForkButtons() {
    if (runtime.destroyed || runtime.cfg.conversationFork === false || !forkCore) {
      removeAllForkButtons(document);
      if (runtime.cfg.conversationFork === false) clearForkToast();
      return;
    }

    const subagentForkBtns = document.querySelectorAll('[data-testid="subagent-tab-conversation"] .' + FORK_BTN_CLS);
    subagentForkBtns.forEach((el) => {
      try {
        el.remove();
      } catch {}
    });

    const candidates = findForkButtonHostCandidates();
    if (candidates.length === 0) {
      removeAllForkButtons(document);
      return;
    }

    const hostCtx = forkCore.inspectHostForkContext(
      candidates[0].toolbarEl || candidates[0].btnContainer,
      document,
      window,
      { needRouter: false }
    );
    if (hostCtx.nativeForkEnabled || hostCtx.isBattleConversation || !hostCtx.forkCapable) {
      removeAllForkButtons(document);
      return;
    }

    const ui = uiText(getLang());
    const btnLabel = ui.forkBtnLabel || 'Fork conversation';
    const btnTitle = ui.forkBtnTitle || 'Fork conversation from here';
    const activeButtons = new Set();

    for (let i = 0; i < candidates.length; i += 1) {
      const { toolbarEl, btnContainer, respEl } = candidates[i];
      if (
        forkCore.hasNativeForkButton(btnContainer) ||
        (toolbarEl && toolbarEl !== btnContainer && forkCore.hasNativeForkButton(toolbarEl))
      ) {
        removeAllForkButtons(btnContainer);
        if (toolbarEl && toolbarEl !== btnContainer) removeAllForkButtons(toolbarEl);
        continue;
      }

      const fs = (toolbarEl || btnContainer).closest?.('fieldset');
      const disabledFs = Boolean(fs && (fs.disabled === true || fs.hasAttribute?.('disabled')));
      const running = disabledFs || forkCore.isTurnRunningFromFiber(toolbarEl || btnContainer, respEl);
      if (running) {
        removeAllForkButtons(btnContainer);
        continue;
      }

      let btn = btnContainer.querySelector?.('.' + FORK_BTN_CLS) || null;
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = FORK_BTN_CLS;
        btn.setAttribute('data-ag-no-i18n', '1');
        btn.setAttribute('aria-label', btnLabel);
        btn.setAttribute('title', btnTitle);
        // Material Symbols "fork_left" (Apache-2.0) — matches Antigravity's native fork icon 1:1
        btn.innerHTML =
          '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true">' +
          '<path d="M530-140V-290.77q-18.77-68.62-66-101.81T360.85-425.77q-16.39,0-33.15,1.88t-32.77,4.65l73.39,74l-42.15,42.15L180-449.23L326.15-595.38l42.15,42.15l-73.39,74q14.77-2.77 30.54-4.15t32.92-1.38q49.39,0 93.96,18.69T530-407.54V-704.69l-74,74l-42.15-42.77L560-819.61L706.15-673.46L664-631.31l-74-73.39V-140H530Z"/>' +
          '</svg>';
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          handleForkClick(btn, toolbarEl, respEl);
        });

        const firstNativeBtn =
          Array.from(btnContainer.children || []).find((c) => c.tagName === 'BUTTON' && !isOwnPluginNode(c)) ||
          Array.from(btnContainer.querySelectorAll?.('button') || []).find((b) => !isOwnPluginNode(b));
        if (firstNativeBtn && firstNativeBtn.parentElement === btnContainer) {
          btnContainer.insertBefore(btn, firstNativeBtn.nextSibling);
        } else {
          btnContainer.appendChild(btn);
        }
      } else {
        if (btn.getAttribute('aria-label') !== btnLabel) btn.setAttribute('aria-label', btnLabel);
        if (btn.getAttribute('title') !== btnTitle) btn.setAttribute('title', btnTitle);
      }

      forkBtnTargetMap.set(btn, { toolbarEl, respEl });
      activeButtons.add(btn);
    }

    document.querySelectorAll('.' + FORK_BTN_CLS).forEach((el) => {
      if (!activeButtons.has(el)) {
        try {
          el.remove();
        } catch {}
      }
    });
  }

  // ── Smart Conversation Rename (... context menu) ───────────────
  const SMART_RENAME_ITEM_CLS = 'ag-cs-smart-rename-item';
  const SMART_RENAME_TOAST_CLS = 'ag-cs-smart-rename-toast';
  const RENAME_LABEL_RE = /^(?:Rename(?: (?:This )?Conversation)?|Edit Conversation Title|重命名(?:对话)?|重新命名(?:此?對話)?|编辑对话标题|編輯對話標題|改名|幫(?:呢個)?對話改名|(?:この)?会話名を変更|会話タイトルを編集|名前(?:を変更|の変更))$/i;
  let smartRenameToastEl = null;
  let smartRenameToastTimer = null;

  function isSmartRenameMenuEnabled() {
    return !runtime.destroyed && runtime.cfg.smartRenameMenu !== false;
  }

  function clearSmartRenameToast() {
    if (smartRenameToastTimer) clearTimeout(smartRenameToastTimer);
    smartRenameToastTimer = null;
    try { smartRenameToastEl?.remove(); } catch {}
    smartRenameToastEl = null;
  }

  function showSmartRenameToast(message, isError = false, durationMs = 2600) {
    if (runtime.destroyed || !message || !document.body) return;
    clearSmartRenameToast();
    const el = document.createElement('div');
    el.className = FILE_TOAST_CLS + ' ' + SMART_RENAME_TOAST_CLS + (isError ? ' is-error' : '');
    el.setAttribute('data-ag-no-i18n', '1');
    el.setAttribute('role', 'status');
    el.textContent = message;
    document.body.appendChild(el);
    smartRenameToastEl = el;
    if (durationMs > 0) {
      smartRenameToastTimer = setTimeout(clearSmartRenameToast, durationMs);
    }
  }

  const rowSelector = '[data-testid="conversation-row-sidebar"][data-cascade-id]';
  const triggerSelector = '[data-testid="conversation-kebab"][aria-haspopup="menu"][aria-expanded="true"]';
  const validCid = id => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
  const renames = new Map();
  let menuItem = null;
  let menuOwner = null;
  let removeMenuNavigation = null;

  function boundMenu(trigger) {
    if (!trigger?.isConnected || !trigger.matches(triggerSelector)) return null;
    const row = trigger.closest(rowSelector);
    const cid = row?.getAttribute('data-cascade-id');
    const menu = document.getElementById(trigger.getAttribute('aria-controls'));
    if (!validCid(cid) || !menu || menu.getAttribute('role') !== 'menu' || !trigger.id ||
        menu.getAttribute('aria-labelledby') !== trigger.id || isOwnPluginNode(menu)) return null;
    return { row, trigger, menu, cid };
  }

  function currentOwner(owner) {
    const current = boundMenu(owner.trigger);
    return current && current.row === owner.row && current.cid === owner.cid && current.menu === owner.menu;
  }

  function requestSmartRename(owner) {
    const { cid, row } = owner;
    if (renames.has(cid)) return;
    const ui = uiText(getLang());
    const page = location.href;
    const activeId = () => runtime.resolveActiveConversationIdForHost?.('', findHostReduxStore?.());
    const initialActive = activeId();
    const switched = () => location.href !== page || !row.isConnected ||
      row.getAttribute('data-cascade-id') !== cid || activeId() !== initialActive;
    const coldDeadline = Date.now() + 4000;
    let target, timer, sent = false;
    let requestId = crypto.randomUUID();
    function dispose() {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      window.removeEventListener('pagehide', navigated);
      window.navigation?.removeEventListener('navigate', navigated);
      target?.frame.removeEventListener('load', navigated);
      renames.delete(cid);
    }
    function finish(reason, title, cleanupFailed = false) {
      dispose();
      if (!isSmartRenameMenuEnabled()) return;
      if (reason === 'canceled' || reason === 'disabled' || switched()) {
        if (smartRenameToastEl === progress) clearSmartRenameToast();
        return;
      }
      const labels = { empty_content: ui.smartRenameEmpty, title_changed: ui.smartRenameChanged,
        timeout: ui.smartRenameTimeout, no_ls_env: ui.smartRenameUnavailable,
        host_unavailable: ui.smartRenameUnavailable, studio_unavailable: ui.smartRenameOpen, busy: ui.smartRenameBusy };
      const message = title ? ui.smartRenameDone + title : labels[reason] || ui.smartRenameFailed;
      showSmartRenameToast(cleanupFailed ? message + ' · ' + ui.smartRenameCleanup : message, !title || cleanupFailed);
    }
    function navigated() { finish('canceled'); }
    function valid() {
      const now = runtime.getStudioCommandFrame();
      return isSmartRenameMenuEnabled() && !switched() && target && now?.frame === target.frame &&
        now.slot === target.slot && now.src === target.src && now.origin === target.origin && now.win === target.win;
    }
    function post(type) {
      try { target.win.postMessage({ type, requestId, conversationId: cid }, target.origin); }
      catch { finish(sent ? 'host_unavailable' : 'studio_unavailable'); }
    }
    function receive(ev) {
      const msg = ev.data;
      if (!target || ev.source !== target.win || ev.origin !== target.origin ||
          msg?.type !== 'ag-cs:rename-result' || msg.requestId !== requestId || msg.conversationId !== cid) return;
      if (!valid()) return navigated();
      if (!sent && msg.result?.ready === true) {
        sent = true;
        target.frame.addEventListener('load', navigated);
        clearTimeout(timer);
        timer = setTimeout(() => finish('timeout'), 29_000);
        post('ag-cs:rename-run');
      } else if (sent && typeof msg.result?.confirm === 'string' && msg.result.confirm.startsWith('confirm-')) {
        requestId = msg.result.confirm;
        post('ag-cs:rename-run');
      } else if (sent && typeof msg.result?.ok === 'boolean') {
        finish(msg.result.reason, msg.result.ok && msg.result.title, msg.result.cleanupFailed);
      }
    }
    function probe() {
      if (switched()) return navigated();
      if (Date.now() >= coldDeadline) return finish('studio_unavailable');
      const next = runtime.getStudioCommandFrame();
      target = next;
      if (target && valid()) post('ag-cs:rename-probe');
      if (renames.has(cid)) timer = setTimeout(probe, 100);
    }
    renames.set(cid, dispose);
    window.addEventListener('message', receive);
    window.addEventListener('pagehide', navigated);
    window.navigation?.addEventListener('navigate', navigated);
    showSmartRenameToast(ui.smartRenameRunning, false, 0);
    const progress = smartRenameToastEl;
    if (!runtime.getStudioCommandFrame()) runtime.openStudioPane?.({ forceSwitch: true });
    probe();
  }

  function removeRenameItem() {
    removeMenuNavigation?.();
    removeMenuNavigation = null;
    menuItem?.remove();
    menuItem = menuOwner = null;
  }

  function teardownSmartRename() {
    removeRenameItem();
    clearSmartRenameToast();
    for (const dispose of renames.values()) dispose();
  }

  function syncSmartRenameMenu() {
    if (!isSmartRenameMenuEnabled()) return removeRenameItem();
    const label = uiText(getLang()).smartRenameMenuLabel;
    if (menuOwner && menuItem?.isConnected && currentOwner(menuOwner) && menuOwner.menu.contains(menuItem)) {
      const labelEl = menuItem.querySelector('[data-ag-cs-smart-rename-label]');
      if (labelEl && labelEl.textContent !== label) labelEl.textContent = label;
      return;
    }
    removeRenameItem();
    for (const trigger of document.querySelectorAll(triggerSelector)) {
      const owner = boundMenu(trigger);
      if (!owner) continue;
      const items = Array.from(owner.menu.querySelectorAll('[role="menuitem"]'))
        .filter(el => el.closest('[role="menu"]') === owner.menu && !isOwnPluginNode(el));
      const rename = items.find(el => el.getAttribute('data-testid') === 'conversation-rename-menu-item') ||
        items.find(el => RENAME_LABEL_RE.test(el.textContent.trim()));
      if (!rename) continue;
      const item = document.createElement(rename.tagName === 'BUTTON' ? 'button' : 'div');
      if (item.tagName === 'BUTTON') item.type = 'button';
      item.className = rename.className.split(/\s+/)
        .filter(name => name !== 'outline-none' && name !== 'no-focus-ring' &&
          !name.startsWith('focus:') && !name.startsWith('data-[highlighted]:'))
        .concat(SMART_RENAME_ITEM_CLS).join(' ');
      item.setAttribute('role', 'menuitem');
      item.setAttribute('tabindex', '-1');
      item.setAttribute('data-ag-no-i18n', '1');
      const ns = 'http://www.w3.org/2000/svg';
      const nativeSvg = rename.querySelector('svg');
      const svg = document.createElementNS(ns, 'svg');
      const iconClass = nativeSvg?.getAttribute('class') || '';
      const attrs = {
        class: (iconClass + ' ag-cs-smart-rename-svg').trim(), viewBox: '0 0 24 24',
        width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8',
        'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
      };
      for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, value);
      const stars = document.createElementNS(ns, 'path');
      stars.setAttribute('d', 'M9 2.75l2.15 5.1 5.1 2.15-5.1 2.15L9 17.25l-2.15-5.1L1.75 10l5.1-2.15L9 2.75z M18.5 12.75l1.22 3.28L23 17.25l-3.28 1.22-1.22 3.28-1.22-3.28L14 17.25l3.28-1.22 1.22-3.28z');
      svg.appendChild(stars);
      const labelSpan = document.createElement('span');
      labelSpan.className = rename.querySelector('span')?.className || 'truncate';
      labelSpan.setAttribute('data-ag-cs-smart-rename-label', '1');
      labelSpan.textContent = label;
      item.appendChild(svg);
      item.appendChild(labelSpan);
      const paint = mode => {
        item.setAttribute('data-ag-cs-smart-rename-active', mode);
        owner.menu.setAttribute('data-ag-cs-smart-rename-current', '');
      };
      const clear = () => {
        item.removeAttribute('data-ag-cs-smart-rename-active');
        owner.menu.removeAttribute('data-ag-cs-smart-rename-current');
      };
      item.addEventListener('focus', () => paint(item.matches(':focus-visible') ? 'keyboard' : 'pointer'));
      item.addEventListener('blur', clear);
      item.addEventListener('pointerenter', ev => {
        if (ev.pointerType === 'touch' || !currentOwner(owner)) return;
        item.focus({ preventScroll: true });
        paint('pointer');
      });
      item.addEventListener('pointerleave', () => {
        if (item.getAttribute('data-ag-cs-smart-rename-active') === 'pointer') clear();
      });
      const triggerRename = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (!ev.isTrusted || !isSmartRenameMenuEnabled() || !currentOwner(owner) || !owner.menu.contains(item)) return;
        owner.menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        owner.trigger.focus({ preventScroll: true });
        requestSmartRename(owner);
      };
      item.addEventListener('click', triggerRename);
      const onKeyDown = ev => {
        if (!ev.isTrusted || !currentOwner(owner)) return;
        const from = ev.target.closest?.('[role="menuitem"]');
        if (from === item && (ev.key === 'Enter' || ev.key === ' ')) return triggerRename(ev);
        if (from?.closest('[role="menu"]') !== owner.menu ||
            !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(ev.key)) return;
        const focusable = Array.from(owner.menu.querySelectorAll('[role="menuitem"]')).filter(el =>
          el.closest('[role="menu"]') === owner.menu && !el.hasAttribute('data-disabled') &&
          el.getAttribute('aria-disabled') !== 'true' && !el.disabled && (el === item || !isOwnPluginNode(el)));
        const index = focusable.indexOf(from);
        if (index === -1) return;
        const next = ev.key === 'Home' ? focusable[0] : ev.key === 'End' ? focusable.at(-1) :
          focusable[(index + focusable.length + (ev.key === 'ArrowDown' ? 1 : -1)) % focusable.length];
        if (from !== item && next !== item) return;
        ev.preventDefault();
        ev.stopPropagation();
        next.focus({ preventScroll: true });
        if (next === item) paint('keyboard');
      };
      owner.menu.addEventListener('keydown', onKeyDown, true);
      removeMenuNavigation = () => {
        owner.menu.removeEventListener('keydown', onKeyDown, true);
        clear();
      };
      rename.after(item);
      menuItem = item;
      menuOwner = owner;
      return;
    }
  }
  return {
    refreshFileMenus, handleFileMenuResult, clearFileLinkToast, closeFileLinkMenu,
    onDocContextMenu, isOwnPluginNode, syncForkedSidebarRows, teardownConversationFork,
    syncConversationForkButtons, syncSmartRenameMenu, teardownSmartRename,
    get openFileMenu() { return openFileMenu; },
  };
});
