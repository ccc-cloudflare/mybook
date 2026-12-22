// 注入目前網頁的標記工具：滑鼠移過高亮區塊，點一下擷取該區塊文字與 selector
// 截圖不由 extension 擷取：使用者自己剪到剪貼簿再貼上
(() => {
  if (window.__mybookPickerInstalled) return;
  window.__mybookPickerInstalled = true;

  let cleanup = null;

  function selectorOf(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      let part = node.tagName.toLowerCase();
      if (node.id) { parts.unshift(`${part}#${CSS.escape(node.id)}`); break; }
      const parent = node.parentElement;
      if (parent) {
        const siblings = [...parent.children].filter((c) => c.tagName === node.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }

  function banner(text) {
    const el = document.createElement('div');
    el.textContent = text;
    el.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);' +
      'z-index:2147483647;background:#000;color:#fff;padding:8px 16px;border-radius:999px;' +
      'font:14px system-ui,sans-serif;pointer-events:none;box-shadow:0 4px 16px #0004';
    document.documentElement.appendChild(el);
    return el;
  }

  function startBlock() {
    if (cleanup) cleanup();
    const tip = banner('mybook：點一下要標記的區塊（Esc 取消）');
    let highlighted = null;
    const prevOutline = new WeakMap();
    const onMove = (e) => {
      const el = e.target;
      if (el === highlighted || el === tip) return;
      if (highlighted) highlighted.style.outline = prevOutline.get(highlighted) || '';
      highlighted = el;
      prevOutline.set(el, el.style.outline);
      el.style.outline = '3px solid #f59e0b';
      el.style.outlineOffset = '2px';
    };
    const onClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const el = e.target;
      const isImage = el.tagName === 'IMG';
      const text = isImage
        ? (el.alt || el.currentSrc || el.src || '')
        : (el.innerText || el.textContent || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 5000);
      chrome.runtime.sendMessage({
        type: 'mybook:block-picked',
        quote: text,
        selector: selectorOf(el),
        title: document.title,
        url: location.href,
      });
      stop();
    };
    const onKey = (e) => { if (e.key === 'Escape') stop(); };
    function stop() {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      if (highlighted) highlighted.style.outline = prevOutline.get(highlighted) || '';
      tip.remove();
      cleanup = null;
    }
    cleanup = stop;
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'mybook:pick-block') startBlock();
  });
})();
