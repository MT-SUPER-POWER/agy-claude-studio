(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createLeftSidebar(runtime) {
  const HEADER = 'button[data-testid="project-header"]';
  const ROW = '[data-testid="conversation-row-sidebar"]';
  const SECTION = '[data-testid="section-header"]';
  const CONV_LIST = '[data-testid="conversation-list-sidebar"]';
  const NAV = '[data-testid="new-conversation-button"], [data-testid="automations-button"], [data-testid="plugins-button"]';
  const EMPTY = /^(?:No conversations yet|还没有对话|尚無對話|仲未有對話|会話はまだありません)$/i;
  const PROJECTS = /^(?:Projects|项目|專案|プロジェクト)$/i;
  const GUIDE = 'data-ag-cs-tree-row';
  const ACTIVE = 'data-ag-cs-project-active';
  const EMPTY_HEADER = 'data-ag-cs-empty-project';
  const PLACEHOLDER = 'data-ag-cs-empty-placeholder';
  const SECTION_CLASS = 'ag-cs-sidebar-extensions';
  const GEMINI_CHAT_URL = 'https://gemini.google.com/app';
  const GEMINI_CHAT_HOST = 'gemini.google.com';
  const MAXIMIZE_RETRY_DELAYS = [0, 50, 120, 240, 420];
  const EXIT_AUX_RETRY_DELAYS = [80, 180, 320];
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const CHAT_TIP = {
    'zh-CN': '在内置浏览器中全宽打开 Gemini Chat',
    'zh-TW': '在內建瀏覽器中全寬開啟 Gemini Chat',
    yue: '喺內置瀏覽器全寬打開 Gemini Chat',
    en: 'Open Gemini Chat full-width in built-in browser',
    ja: '内蔵ブラウザで Gemini Chat を全幅で開く',
  };

  let tagged = new Map();
  let emptyFolders = new Map();
  let section = null;
  let maximizeTimer = null;
  let maximizeGen = 0;
  let exitAuxTimer = null;
  let exitAuxGen = 0;
  let openChatGen = 0;
  let openChatPending = false;
  let chatSessionActive = false;
  let collapsedLeftOnEnter = false;
  let maximizedOnEnter = false;
  let openedAuxOnEnter = false;

  function hasChatSessionState() {
    return Boolean(
      chatSessionActive ||
      collapsedLeftOnEnter ||
      maximizedOnEnter ||
      openedAuxOnEnter ||
      openChatPending ||
      maximizeTimer !== null ||
      exitAuxTimer !== null
    );
  }

  function invalidateOpenChatOp() {
    openChatGen += 1;
    openChatPending = false;
  }

  function resetChatSessionState() {
    chatSessionActive = false;
    collapsedLeftOnEnter = false;
    maximizedOnEnter = false;
    openedAuxOnEnter = false;
  }

  function reconcileChatSessionState() {
    if (collapsedLeftOnEnter && isLeftSidebarOpen()) {
      collapsedLeftOnEnter = false;
    }
    if (
      chatSessionActive &&
      !openChatPending &&
      maximizeTimer === null &&
      !isHostAuxMaximized() &&
      !isChatBrowserActive()
    ) {
      resetChatSessionState();
    }
  }

  function chatTipText() {
    const lang = typeof runtime.getLang === 'function' ? runtime.getLang() : 'en';
    return CHAT_TIP[lang] || CHAT_TIP.en;
  }

  function pane() {
    const split = document.querySelector('[data-testid="sidebar-split"]');
    const left = split?.children?.[0];
    if (!left?.querySelector?.('[data-testid="new-conversation-button"]') ||
        left.querySelector('[data-testid="conversation-view"], [data-testid="agent-input-box"], [data-testid="aux-pane-split"]')) return null;
    return left;
  }

  function placeholder(body) {
    // Match a whole, single-purpose text row, not arbitrary descendant text or a chat title.
    let el = body;
    for (let i = 0; i < 8 && el; i++) {
      if (!['DIV', 'SPAN', 'P', 'LI'].includes(el.tagName) ||
          el.hasAttribute('tabindex') || el.hasAttribute('contenteditable') ||
          (el.hasAttribute('role') && !['note', 'status', 'presentation'].includes(el.getAttribute('role')))) return false;
      if (!el.children.length) return EMPTY.test(String(body.textContent || '').trim());
      if (el.children.length !== 1) return false;
      el = el.children[0];
    }
    return false;
  }

  function folderFor(header, left) {
    // Never infer membership from indentation or the nearest preceding header. Require
    // an isolated pair: one header (possibly wrapped), then a distinct content branch.
    for (let h = header, depth = 0; h && depth < 4; h = h.parentElement, depth++) {
      const group = h.parentElement;
      if (!group || group === left) break;
      if (group.children.length !== 2 || group.children[0] !== h) continue;
      const body = group.children[1];
      if (group.querySelectorAll(HEADER).length !== 1 ||
          group.querySelector(SECTION + ', ' + NAV) || h.querySelector(ROW)) continue;
      const rows = body.matches(ROW) ? [body] : Array.from(body.querySelectorAll(ROW));
      if (rows.length) return { rows };
      if (placeholder(body)) return { empty: body };
    }
    return null;
  }

  function openDisclosure(header) {
    return header.getAttribute('aria-expanded') === 'true' && !header.disabled &&
      !header.hasAttribute('disabled') && header.getAttribute('aria-disabled') !== 'true' &&
      !header.hasAttribute('aria-haspopup');
  }

  function plainClick(ev) {
    return ev?.isTrusted === true && !ev.defaultPrevented && !ev.ctrlKey && !ev.altKey &&
      !ev.shiftKey && !ev.metaKey && (ev.button == null || ev.button === 0);
  }

  function isRowSelected(row) {
    return row.getAttribute('data-selected') === 'true' ||
      row.getAttribute('aria-current') === 'page' ||
      row.getAttribute('aria-selected') === 'true';
  }

  function parseTranslateY(el) {
    const raw = el?.style?.transform || el?.getAttribute?.('style') || '';
    const m = /translateY\(\s*(-?\d+(?:\.\d+)?)px\s*\)/i.exec(raw);
    return m ? Number(m[1]) : null;
  }

  function sortedFlatEntries(list) {
    const entries = Array.from(list.children).map((el, idx) => ({
      el, idx, y: parseTranslateY(el),
    }));
    entries.sort((a, b) => {
      if (a.y !== null && b.y !== null) return a.y - b.y || a.idx - b.idx;
      if (a.y === null && b.y === null) return a.idx - b.idx;
      return a.y === null ? (a.idx === 0 ? -1 : 1) : (b.idx === 0 ? 1 : -1);
    });
    return entries;
  }

  function flatEmptyFor(header, left) {
    if (!header || !left) return null;
    for (const container of left.querySelectorAll('[data-testid="conversation-list-sidebar"]')) {
      for (const list of Array.from(container.children).filter(c => c.tagName === 'DIV')) {
        const entries = sortedFlatEntries(list);
        for (let i = 0; i < entries.length; i++) {
          const item = entries[i].el;
          const hdr = item.matches?.(HEADER) ? item : item.querySelector?.(HEADER);
          if (hdr !== header) continue;
          if (!openDisclosure(hdr)) return null;
          const nextItem = entries[i + 1]?.el;
          if (!nextItem || nextItem.matches?.(SECTION) || nextItem.querySelector?.(SECTION) ||
              nextItem.matches?.(HEADER) || nextItem.querySelector?.(HEADER) ||
              nextItem.matches?.(ROW) || nextItem.querySelector?.(ROW) ||
              !placeholder(nextItem)) return null;
          const hdrDropId = item.getAttribute?.('data-sidebar-section-drop-id') ||
            hdr.getAttribute?.('data-sidebar-section-drop-id') || '';
          const nextDropId = nextItem.getAttribute?.('data-sidebar-section-drop-id') || '';
          if (hdrDropId && nextDropId && hdrDropId !== nextDropId) return null;
          return nextItem;
        }
      }
    }
    return null;
  }

  function syncFolders(left) {
    const next = new Map(), empties = new Map(), matchedHeaders = new Set();
    const { sidebarPolish, sidebarEmptyCollapse } = runtime.cfg;
    if (left && (sidebarPolish || sidebarEmptyCollapse)) {
      for (const header of left.querySelectorAll(HEADER)) {
        const folder = folderFor(header, left);
        if (!folder) continue;
        matchedHeaders.add(header);
        if (sidebarPolish && folder.rows) {
          for (const row of folder.rows) next.set(row, [GUIDE, '1']);
          if (folder.rows.some(isRowSelected)) next.set(header, [ACTIVE, '1']);
        }
        if (sidebarEmptyCollapse && folder.empty && openDisclosure(header)) {
          const prev = emptyFolders.get(header);
          const name = header.textContent;
          const open = prev?.body === folder.empty && prev.name === name && prev.open;
          empties.set(header, { body: folder.empty, name, open: !!open });
          next.set(header, [EMPTY_HEADER, open ? 'expanded' : 'collapsed']);
          next.set(folder.empty, [PLACEHOLDER, open ? 'shown' : 'hidden']);
        }
      }
      if (sidebarPolish || sidebarEmptyCollapse) {
        for (const container of left.querySelectorAll('[data-testid="conversation-list-sidebar"]')) {
          for (const list of Array.from(container.children).filter(c => c.tagName === 'DIV')) {
            const entries = sortedFlatEntries(list);
            let currentHeader = null, currentHeaderDropId = '', currentRows = [], currentEmpty = null;
            const flushProject = () => {
              if (sidebarPolish && currentHeader && currentRows.length) {
                for (const row of currentRows) next.set(row, [GUIDE, '1']);
                if (currentRows.some(isRowSelected)) next.set(currentHeader, [ACTIVE, '1']);
              }
              if (sidebarEmptyCollapse && currentHeader && !currentRows.length && currentEmpty) {
                const prev = emptyFolders.get(currentHeader);
                const name = currentHeader.textContent;
                const open = prev?.body === currentEmpty && prev.name === name && prev.open;
                empties.set(currentHeader, { body: currentEmpty, name, open: !!open, flat: true });
                next.set(currentHeader, [EMPTY_HEADER, open ? 'expanded' : 'collapsed']);
                next.set(currentEmpty, [PLACEHOLDER, open ? 'shown' : 'hidden']);
              }
              currentHeader = null;
              currentHeaderDropId = '';
              currentRows = [];
              currentEmpty = null;
            };
            for (const { el: item } of entries) {
              if (item.matches?.(SECTION) || item.querySelector?.(SECTION)) {
                flushProject();
                continue;
              }
              const hdr = item.matches?.(HEADER) ? item : item.querySelector?.(HEADER);
              if (hdr) {
                flushProject();
                if (!matchedHeaders.has(hdr) && openDisclosure(hdr)) {
                  currentHeader = hdr;
                  currentHeaderDropId = item.getAttribute?.('data-sidebar-section-drop-id') ||
                    hdr.getAttribute?.('data-sidebar-section-drop-id') || '';
                }
                continue;
              }
              const rowEl = item.matches?.(ROW) ? item : item.querySelector?.(ROW);
              if (rowEl) {
                if (currentHeader) {
                  currentRows.push(rowEl);
                  currentEmpty = null;
                }
                continue;
              }
              const itemDropId = item.getAttribute?.('data-sidebar-section-drop-id') || '';
              if (currentHeader && !currentRows.length && !currentEmpty && placeholder(item) &&
                  (!currentHeaderDropId || !itemDropId || currentHeaderDropId === itemDropId)) {
                currentEmpty = item;
                continue;
              }
              flushProject();
            }
            flushProject();
          }
        }
      }
    }
    for (const [el, [attr]] of tagged) {
      if (next.get(el)?.[0] !== attr) el.removeAttribute(attr);
    }
    for (const [el, [attr, value]] of next) {
      if (el.getAttribute(attr) !== value) el.setAttribute(attr, value);
    }
    tagged = next;
    emptyFolders = empties;
  }

  function onEmptyProjectClick(ev) {
    if (!runtime.cfg.sidebarEmptyCollapse || !emptyFolders.size || !plainClick(ev)) return false;
    const header = ev.target?.closest?.(HEADER);
    const state = emptyFolders.get(header);
    const left = state && pane();
    // React may have changed the folder between the last observer pass and this click.
    if (!state || !left?.contains(header) || !openDisclosure(header) || state.name !== header.textContent ||
        ev.target.closest('button, a, [role="button"], [role="menuitem"], [aria-haspopup], [tabindex], input') !== header) return false;
    const validBody = state.flat
      ? (state.body?.isConnected && left.contains(state.body) && flatEmptyFor(header, left) === state.body)
      : (folderFor(header, left)?.empty === state.body);
    if (!validBody) return false;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation?.();
    state.open = !state.open;
    header.setAttribute(EMPTY_HEADER, state.open ? 'expanded' : 'collapsed');
    state.body.setAttribute(PLACEHOLDER, state.open ? 'shown' : 'hidden');
    return true;
  }

  function isHairlineDivider(el) {
    if (!el || el.nodeType !== 1 || el.children?.length) return false;
    if (String(el.textContent || '').trim()) return false;
    return /\bh-px\b/.test(String(el.className || ''));
  }

  function findSlotBefore(anchor, left, nav, { requireFirstSection = null, forbidPriorSections = false } = {}) {
    if (!anchor || !nav.length) return null;
    for (let before = anchor; before && before !== left; before = before.parentElement) {
      const parent = before.parentElement;
      if (!parent) break;
      // Inserting before a larger wrapper is only safe if Projects is its first section.
      if (requireFirstSection && before !== requireFirstSection &&
          before.querySelector(SECTION + ', ' + HEADER) !== requireFirstSection) {
        break;
      }
      if (nav.some(n => before === n || before.contains(n))) break;
      const kids = Array.from(parent.children);
      const index = kids.indexOf(before);
      if (index > 0 && nav.every(n => kids.slice(0, index).some(k => k === n || k.contains(n)))) {
        if (forbidPriorSections && kids.slice(0, index).some(k =>
          k.matches?.(SECTION + ', ' + HEADER) || k.querySelector?.(SECTION + ', ' + HEADER)
        )) {
          return null;
        }
        const prev = kids[index - 1];
        if (isHairlineDivider(prev)) {
          return { parent, before: prev };
        }
        return { parent, before };
      }
    }
    return null;
  }

  function sectionSlot(left) {
    if (!left) return null;
    const nav = Array.from(left.querySelectorAll(NAV));
    if (!nav.length) return null;
    const convLists = Array.from(left.querySelectorAll(CONV_LIST));
    if (convLists.length === 1) {
      const slot = findSlotBefore(convLists[0], left, nav, { forbidPriorSections: true });
      if (slot) return slot;
    }
    const headings = Array.from(left.querySelectorAll(SECTION)).filter(el =>
      PROJECTS.test(String(el.querySelector('h2')?.textContent || '').trim()));
    if (headings.length !== 1) return null;
    return findSlotBefore(headings[0], left, nav, { requireFirstSection: headings[0] });
  }

  function clearMaximizeRetry() {
    maximizeGen += 1;
    if (maximizeTimer) {
      clearTimeout(maximizeTimer);
      maximizeTimer = null;
    }
  }

  function clearExitAuxRetry() {
    exitAuxGen += 1;
    if (exitAuxTimer) {
      clearTimeout(exitAuxTimer);
      exitAuxTimer = null;
    }
  }

  function isGeminiChatUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s) return false;
    if (typeof URL === 'function') {
      try {
        const parsed = new URL(s);
        return (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
          parsed.hostname.toLowerCase() === GEMINI_CHAT_HOST;
      } catch {
        return false;
      }
    }
    return /^https?:\/\/gemini\.google\.com(?:[/?#]|$)/i.test(s);
  }

  function readBrowserTabMeta(btn) {
    if (!btn) return null;
    let tabId = String(btn.getAttribute?.('data-tab-id') || '').trim();
    const urls = [];
    let isBrowser = tabId.startsWith('browser__') || tabId === 'browser';
    try {
      const fk = Object.keys(btn).find(k => k.startsWith('__reactFiber'));
      let f = fk ? btn[fk] : null;
      for (let i = 0; i < 6 && f; i += 1, f = f.return) {
        const tab = f?.memoizedProps?.tab;
        if (!tab || typeof tab !== 'object') continue;
        if (!tabId && typeof tab.id === 'string') tabId = tab.id.trim();
        if (tabId.startsWith('browser__') || tabId === 'browser') isBrowser = true;
        const customView = tab.content?.customView;
        if (customView && typeof customView === 'object') {
          const rawInputs = customView.serializedInputs;
          if (typeof rawInputs === 'string' && rawInputs.trim()) {
            try {
              const parsed = JSON.parse(rawInputs);
              if (parsed?.entryUrl) urls.push(String(parsed.entryUrl));
              if (parsed?.initialUrl) urls.push(String(parsed.initialUrl));
              if (parsed?.url) urls.push(String(parsed.url));
              if (parsed?.tabId && String(parsed.tabId).startsWith('browser__')) isBrowser = true;
            } catch {}
          } else if (rawInputs && typeof rawInputs === 'object') {
            if (rawInputs.entryUrl) urls.push(String(rawInputs.entryUrl));
            if (rawInputs.initialUrl) urls.push(String(rawInputs.initialUrl));
            if (rawInputs.url) urls.push(String(rawInputs.url));
          }
        }
        break;
      }
    } catch {}
    if (!isBrowser && !urls.length) return null;
    return { tabId, btn, isBrowser, urls };
  }

  function findExistingGeminiBrowserTab() {
    const strip = document.querySelector('[data-side-panel-strip]');
    if (!strip) return null;
    const activeTabId = String(strip.getAttribute?.('data-active-tab-id') || '').trim();
    const urlInput = document.querySelector('[data-testid="browser-url-input"]');
    const activeInputIsGemini = isGeminiChatUrl(urlInput?.value || urlInput?.getAttribute?.('value') || '');
    let fallbackMatch = null;
    for (const btn of Array.from(strip.querySelectorAll?.('button') || [])) {
      const meta = readBrowserTabMeta(btn);
      if (!meta || !meta.isBrowser) continue;
      const isActive = Boolean(activeTabId && meta.tabId && meta.tabId === activeTabId) ||
        btn.getAttribute?.('aria-selected') === 'true' ||
        btn.getAttribute?.('data-active') === 'true';
      const matchesGemini = meta.urls.some(isGeminiChatUrl) || (isActive && activeInputIsGemini);
      if (!matchesGemini) continue;
      const hit = { tabId: meta.tabId, btn, isActive };
      if (isActive) return hit;
      if (!fallbackMatch) fallbackMatch = hit;
    }
    return fallbackMatch;
  }

  function isHostAuxMaximized() {
    const split = document.querySelector('[data-testid="aux-pane-split"]');
    if (!split) return false;
    const trans = split.getAttribute?.('data-split-transition') || '';
    if (trans === 'maximizing') return true;
    if (trans === 'restoring') return false;
    for (const ch of Array.from(split.children || [])) {
      if (ch?.getAttribute?.('data-split-overlaid') === 'true') return true;
    }
    return false;
  }

  function isHostBrowserTabActive() {
    const aux = document.querySelector('[data-aux-pane-open]');
    if (!aux || aux.getAttribute('data-aux-pane-open') === 'false') return false;
    const tabId = document.querySelector('[data-side-panel-strip]')?.getAttribute?.('data-active-tab-id') || '';
    return tabId.startsWith('browser__') || tabId === 'browser';
  }

  function isChatBrowserActive() {
    if (!isHostBrowserTabActive()) return false;
    const urlInput = document.querySelector('[data-testid="browser-url-input"]');
    if (urlInput) {
      const rawUrl = String(urlInput.value || urlInput.getAttribute?.('value') || '').trim();
      if (rawUrl) return isGeminiChatUrl(rawUrl);
    }
    const existing = findExistingGeminiBrowserTab();
    if (existing) return existing.isActive;
    // Fallback for minimal/mock DOM without URL input or React fiber metadata.
    const strip = document.querySelector('[data-side-panel-strip]');
    const hasButtons = Boolean(strip?.querySelector?.('button'));
    return !hasButtons;
  }

  function tryCloseAuxAfterExit(gen, attemptIndex) {
    if (gen !== exitAuxGen || runtime.destroyed) return;
    if (isHostAuxMaximized()) {
      const nextIdx = attemptIndex + 1;
      if (nextIdx < EXIT_AUX_RETRY_DELAYS.length) {
        exitAuxTimer = setTimeout(() => {
          exitAuxTimer = null;
          tryCloseAuxAfterExit(gen, nextIdx);
        }, EXIT_AUX_RETRY_DELAYS[nextIdx]);
      }
      return;
    }
    const split = document.querySelector('[data-testid="aux-pane-split"]');
    const trans = split?.getAttribute?.('data-split-transition') || '';
    if (trans === 'restoring') {
      const nextIdx = attemptIndex + 1;
      if (nextIdx < EXIT_AUX_RETRY_DELAYS.length) {
        exitAuxTimer = setTimeout(() => {
          exitAuxTimer = null;
          tryCloseAuxAfterExit(gen, nextIdx);
        }, EXIT_AUX_RETRY_DELAYS[nextIdx]);
      }
      return;
    }
    const aux = document.querySelector('[data-aux-pane-open]');
    if (aux && aux.getAttribute('data-aux-pane-open') === 'true' && isChatBrowserActive()) {
      const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
      if (toggleBtn && typeof toggleBtn.click === 'function' && !toggleBtn.disabled) {
        try { toggleBtn.click(); } catch {}
        runtime.scheduleSync?.();
      }
    }
  }

  function findLeftSidebarToggle() {
    const btn = document.querySelector('[data-testid="sidebar-toggle"]');
    return btn && typeof btn.click === 'function' && !btn.disabled ? btn : null;
  }

  function isLeftSidebarOpen() {
    const toggle = findLeftSidebarToggle();
    const expanded = toggle?.getAttribute?.('aria-expanded');
    if (expanded === 'true') return true;
    if (expanded === 'false') return false;
    const left = pane();
    if (!left) return false;
    const wStyle = String(left.style?.width || '').trim();
    if (wStyle === '0px' || wStyle === '0') return false;
    const rect = typeof left.getBoundingClientRect === 'function' ? left.getBoundingClientRect() : null;
    if (rect && Number.isFinite(rect.width)) {
      if (rect.width <= 4 || rect.right <= 4) return false;
      return true;
    }
    return true;
  }

  function collapseLeftSidebarForChat() {
    const toggle = findLeftSidebarToggle();
    if (!toggle || !isLeftSidebarOpen()) return false;
    try {
      toggle.click();
      collapsedLeftOnEnter = true;
      return true;
    } catch {}
    return false;
  }

  function restoreLeftSidebarAfterChat() {
    if (!collapsedLeftOnEnter) return false;
    collapsedLeftOnEnter = false;
    const toggle = findLeftSidebarToggle();
    if (!toggle || isLeftSidebarOpen()) return false;
    try {
      toggle.click();
      return true;
    } catch {}
    return false;
  }

  function exitChatMode() {
    if (runtime.destroyed) return false;
    invalidateOpenChatOp();
    clearMaximizeRetry();
    clearExitAuxRetry();
    let acted = false;
    if (isHostAuxMaximized()) {
      const maxBtn = document.querySelector('[data-testid="toggle-maximize-pane"]');
      if (maxBtn && typeof maxBtn.click === 'function' && !maxBtn.disabled) {
        try { maxBtn.click(); } catch {}
        acted = true;
      }
    }
    maximizedOnEnter = false;
    if (acted) {
      restoreLeftSidebarAfterChat();
      resetChatSessionState();
      const gen = exitAuxGen;
      exitAuxTimer = setTimeout(() => {
        exitAuxTimer = null;
        tryCloseAuxAfterExit(gen, 0);
      }, EXIT_AUX_RETRY_DELAYS[0]);
      runtime.scheduleSync?.();
      return true;
    }
    const aux = document.querySelector('[data-aux-pane-open]');
    if (aux && aux.getAttribute('data-aux-pane-open') === 'true' && isChatBrowserActive()) {
      const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
      if (toggleBtn && typeof toggleBtn.click === 'function' && !toggleBtn.disabled) {
        try { toggleBtn.click(); } catch {}
        restoreLeftSidebarAfterChat();
        resetChatSessionState();
        runtime.scheduleSync?.();
        return true;
      }
    }
    if (collapsedLeftOnEnter) {
      const restored = restoreLeftSidebarAfterChat();
      resetChatSessionState();
      if (restored) runtime.scheduleSync?.();
      return restored;
    }
    resetChatSessionState();
    return false;
  }

  function restoreChatSessionOnDisableOrTeardown({ isTeardown = false } = {}) {
    reconcileChatSessionState();
    invalidateOpenChatOp();
    clearMaximizeRetry();
    const hadSession = chatSessionActive || collapsedLeftOnEnter || maximizedOnEnter || openedAuxOnEnter;
    if (!hadSession) {
      if (isTeardown) clearExitAuxRetry();
      resetChatSessionState();
      return false;
    }
    clearExitAuxRetry();
    const shouldCloseAux = openedAuxOnEnter;
    const shouldUnmaximize = (maximizedOnEnter || chatSessionActive) && isHostAuxMaximized() && isChatBrowserActive();
    let unmaximized = false;
    if (shouldUnmaximize) {
      const maxBtn = document.querySelector('[data-testid="toggle-maximize-pane"]');
      if (maxBtn && typeof maxBtn.click === 'function' && !maxBtn.disabled) {
        try {
          maxBtn.click();
          unmaximized = true;
        } catch {}
      }
    }
    const restoredLeft = restoreLeftSidebarAfterChat();
    let closedAux = false;
    if (shouldCloseAux) {
      const split = document.querySelector('[data-testid="aux-pane-split"]');
      const trans = split?.getAttribute?.('data-split-transition') || '';
      const aux = document.querySelector('[data-aux-pane-open]');
      if (!isHostAuxMaximized() && (isTeardown || trans !== 'restoring')) {
        if (aux && aux.getAttribute('data-aux-pane-open') === 'true' && isChatBrowserActive()) {
          const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
          if (toggleBtn && typeof toggleBtn.click === 'function' && !toggleBtn.disabled) {
            try {
              toggleBtn.click();
              closedAux = true;
            } catch {}
          }
        }
      } else if (!isTeardown && !runtime.destroyed && (unmaximized || trans === 'restoring')) {
        const gen = exitAuxGen;
        exitAuxTimer = setTimeout(() => {
          exitAuxTimer = null;
          tryCloseAuxAfterExit(gen, 0);
        }, EXIT_AUX_RETRY_DELAYS[0]);
      }
    }
    resetChatSessionState();
    const acted = unmaximized || restoredLeft || closedAux;
    if (acted && !isTeardown && !runtime.destroyed) {
      runtime.scheduleSync?.();
    }
    return acted;
  }

  function tryClickNativeMaximize(gen, attemptIndex) {
    if (gen !== maximizeGen || runtime.destroyed || !runtime.cfg.sidebarExtensionsSection) return;
    const chatActive = isChatBrowserActive();
    if (isHostAuxMaximized() && chatActive) {
      runtime.scheduleSync?.();
      return;
    }
    if (chatActive && !isHostAuxMaximized()) {
      const maxBtn = document.querySelector('[data-testid="toggle-maximize-pane"]');
      if (maxBtn && typeof maxBtn.click === 'function' && !maxBtn.disabled) {
        try {
          maxBtn.click();
          maximizedOnEnter = true;
        } catch {}
        runtime.scheduleSync?.();
        return;
      }
    }
    const nextIdx = attemptIndex + 1;
    if (nextIdx < MAXIMIZE_RETRY_DELAYS.length) {
      maximizeTimer = setTimeout(() => {
        maximizeTimer = null;
        tryClickNativeMaximize(gen, nextIdx);
      }, MAXIMIZE_RETRY_DELAYS[nextIdx]);
      return;
    }
    if (!chatActive) {
      const restored = restoreLeftSidebarAfterChat();
      resetChatSessionState();
      if (restored) runtime.scheduleSync?.();
    }
  }

  function scheduleNativeMaximize() {
    clearMaximizeRetry();
    if (isHostAuxMaximized() && isChatBrowserActive()) return;
    const gen = maximizeGen;
    maximizeTimer = setTimeout(() => {
      maximizeTimer = null;
      tryClickNativeMaximize(gen, 0);
    }, MAXIMIZE_RETRY_DELAYS[0]);
  }

  function findBrowserPaneOpener() {
    const activeCid = typeof runtime.foregroundConversationId === 'function' ? runtime.foregroundConversationId() : '';
    const norm = typeof runtime.normalizeCascadeId === 'function' ? runtime.normalizeCascadeId : s => s || '';
    let previewFallback = null;
    const searchFiber = (start, limit) => {
      if (!start) return null;
      const queue = [start];
      let visited = 0;
      while (queue.length && visited < limit) {
        const f = queue.shift();
        visited += 1;
        const v = f?.memoizedProps?.value;
        if (v && typeof v === 'object') {
          if (typeof v.openUrlInBrowserPane === 'function' && v.isBrowserPaneAvailable !== false) {
            return v.openUrlInBrowserPane;
          }
          if (!previewFallback && typeof v.openUrlInPreview === 'function') {
            previewFallback = v.openUrlInPreview;
          }
        }
        if (f?.child) queue.push(f.child);
        if (f?.sibling) queue.push(f.sibling);
      }
      return null;
    };
    try {
      const convoViews = Array.from(document.querySelectorAll('[data-testid="conversation-view"]'));
      const activeView =
        convoViews.find(el => {
          const cid = norm(el.getAttribute?.('data-cascade-id')) || String(el.getAttribute?.('data-cascade-id') || '').trim();
          return activeCid && cid === activeCid;
        }) ||
        convoViews.find(el => {
          const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
          return r && r.width > 0 && r.height > 0;
        }) ||
        null;
      if (activeView) {
        const cfk = Object.keys(activeView).find(k => k.startsWith('__reactFiber'));
        if (cfk && activeView[cfk]) {
          const hit = searchFiber(activeView[cfk], 4000);
          if (hit) return hit;
        }
      }
      const rootEl = document.getElementById('root') || document.body?.firstElementChild;
      if (rootEl) {
        const fk = Object.keys(rootEl).find(k => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
        const start = fk ? rootEl[fk]?.current || rootEl[fk] : null;
        const rootHit = searchFiber(start, 12000);
        if (rootHit) return rootHit;
      }
    } catch {}
    return previewFallback;
  }

  function openExternalUrl(url) {
    const target = url || GEMINI_CHAT_URL;
    try {
      const ext = typeof window !== 'undefined' && window.electronNative?.openExternal;
      if (typeof ext === 'function') {
        void Promise.resolve(ext(target)).catch(() => {});
        return true;
      }
    } catch {}
    try {
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(target, '_blank', 'noopener');
        return true;
      }
    } catch {}
    return false;
  }

  function enterChatSessionAfterOpen({ wasAuxClosed = false } = {}) {
    if (runtime.destroyed || !runtime.cfg.sidebarExtensionsSection) return false;
    chatSessionActive = true;
    if (wasAuxClosed) openedAuxOnEnter = true;
    collapseLeftSidebarForChat();
    scheduleNativeMaximize();
    runtime.scheduleSync?.();
    return true;
  }

  function openNativeBrowserChat() {
    if (runtime.destroyed || !runtime.cfg.sidebarExtensionsSection) return false;
    clearExitAuxRetry();
    invalidateOpenChatOp();
    // Clicking Chat again while already in maximized Gemini Chat toggles back cleanly.
    if (isHostAuxMaximized() && isChatBrowserActive()) {
      return exitChatMode();
    }
    const existing = findExistingGeminiBrowserTab();
    if (existing && existing.btn && typeof existing.btn.click === 'function') {
      const aux = document.querySelector('[data-aux-pane-open]');
      const isAuxOpen = aux ? aux.getAttribute('data-aux-pane-open') === 'true' : true;
      if (!isAuxOpen) {
        const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
        if (toggleBtn && typeof toggleBtn.click === 'function' && !toggleBtn.disabled) {
          try {
            toggleBtn.click();
            openedAuxOnEnter = true;
          } catch {}
        }
      }
      if (!existing.isActive) {
        try { existing.btn.click(); } catch {}
      }
      chatSessionActive = true;
      collapseLeftSidebarForChat();
      scheduleNativeMaximize();
      runtime.scheduleSync?.();
      return true;
    }
    const opener = findBrowserPaneOpener();
    if (typeof opener === 'function') {
      const auxBefore = document.querySelector('[data-aux-pane-open]');
      const wasAuxClosed = Boolean(auxBefore && auxBefore.getAttribute('data-aux-pane-open') === 'false');
      try {
        const opened = opener(GEMINI_CHAT_URL);
        if (opened && typeof opened.then === 'function') {
          const gen = openChatGen;
          openChatPending = true;
          opened.then(
            res => {
              if (gen !== openChatGen) return;
              openChatPending = false;
              if (runtime.destroyed || !runtime.cfg.sidebarExtensionsSection) return;
              if (res === false) {
                restoreLeftSidebarAfterChat();
                resetChatSessionState();
                openExternalUrl(GEMINI_CHAT_URL);
                return;
              }
              enterChatSessionAfterOpen({ wasAuxClosed });
            },
            () => {
              if (gen !== openChatGen) return;
              openChatPending = false;
              if (runtime.destroyed || !runtime.cfg.sidebarExtensionsSection) return;
              restoreLeftSidebarAfterChat();
              resetChatSessionState();
              openExternalUrl(GEMINI_CHAT_URL);
            }
          );
          return true;
        }
        if (opened !== false) {
          return enterChatSessionAfterOpen({ wasAuxClosed });
        }
      } catch {}
    }
    return openExternalUrl(GEMINI_CHAT_URL);
  }

  function makeSvg(paths, size = 15) {
    const create = typeof document.createElementNS === 'function'
      ? tag => document.createElementNS(SVG_NS, tag)
      : tag => document.createElement(tag);
    const svg = create('svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.75');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = create('path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  function removeSectionNode() {
    if (section) {
      section.node.remove(); // The only sidebar node we remove is our own section.
      section = null;
    }
  }

  function createSection() {
    const node = document.createElement('section');
    node.className = SECTION_CLASS;
    node.setAttribute('data-ag-no-i18n', '1');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ag-cs-chat-nav-btn';
    btn.setAttribute('data-testid', 'ag-cs-sidebar-chat-btn');

    const icon = document.createElement('span');
    icon.className = 'ag-cs-chat-nav-icon';
    icon.appendChild(makeSvg([
      'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z',
      'M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z',
    ], 15));

    const label = document.createElement('span');
    label.className = 'ag-cs-chat-nav-label';
    label.textContent = 'Chat';

    btn.append(icon, label);
    node.appendChild(btn);

    const owner = { node, btn, icon, label };
    btn.addEventListener('click', ev => {
      if (!plainClick(ev) || !node.isConnected || section !== owner || !runtime.cfg.sidebarExtensionsSection) return;
      openNativeBrowserChat();
    });
    return owner;
  }

  function syncSection(left) {
    reconcileChatSessionState();
    if (!runtime.cfg.sidebarExtensionsSection) {
      removeSectionNode();
      restoreChatSessionOnDisableOrTeardown({ isTeardown: false });
      return;
    }
    const slot = sectionSlot(left);
    if (!slot) {
      // Left sidebar may be temporarily collapsed/unmounted by host React (e.g. right after
      // collapseLeftSidebarForChat() or during SPA remount). Only remove our DOM node and
      // preserve active Chat session restore tracking.
      removeSectionNode();
      return;
    }
    const s = section ||= createSection();
    const kids = Array.from(slot.parent.children);
    if (s.node.parentElement !== slot.parent || kids[kids.indexOf(slot.before) - 1] !== s.node) {
      slot.parent.insertBefore(s.node, slot.before);
    }
    const tip = chatTipText();
    if (s.btn.title !== tip) s.btn.title = tip;
    const active = isHostAuxMaximized() && isChatBrowserActive();
    if (active) {
      if (s.btn.getAttribute('aria-current') !== 'page') s.btn.setAttribute('aria-current', 'page');
    } else if (s.btn.hasAttribute('aria-current')) {
      s.btn.removeAttribute('aria-current');
    }
  }

  function syncLeftSidebar() {
    const cfg = runtime.cfg;
    if (!cfg.sidebarPolish && !cfg.sidebarEmptyCollapse && !cfg.sidebarExtensionsSection && !tagged.size && !section && !hasChatSessionState()) return;
    const left = (cfg.sidebarPolish || cfg.sidebarEmptyCollapse || cfg.sidebarExtensionsSection) ? pane() : null;
    syncFolders(left);
    syncSection(left);
  }

  function teardownLeftSidebar() {
    removeSectionNode();
    restoreChatSessionOnDisableOrTeardown({ isTeardown: true });
    syncFolders(null);
  }

  return {
    syncLeftSidebar,
    teardownLeftSidebar,
    onEmptyProjectClick,
    openNativeBrowserChat,
    isChatBrowserActive,
    exitChatMode,
  };
});
