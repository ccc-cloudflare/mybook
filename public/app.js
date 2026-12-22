// mybook 前端：單頁 vanilla JS，只跟 /api 溝通；同一份前端在 Cloudflare / rucloud / PWA 都能跑
const $ = (id) => document.getElementById(id);
const api = async (path, opts = {}) => {
  const headers = { ...opts.headers };
  if (!(opts.body instanceof FormData)) headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  const r = await fetch(path, {
    credentials: 'same-origin',
    ...opts,
    headers,
  });
  let data = {};
  try { data = await r.json(); } catch (e) { /* 精簡回應 */ }
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
};

const state = { me: null, zone: 'plaza', tab: 'recommend', cursor: null, postId: null, query: '', dmName: null, display: localStorage.getItem('displayMode') || 'full', tagList: [], tagExpanded: false, tagFilter: '' };
const ZONE_VISIBILITY = { plaza: 'public', followers: 'followers', private: 'private' };
const VISIBILITY_LABEL = { public: t('🌐 公開'), followers: t('👥 追蹤者'), private: t('🔒 私人') };

// ---------- 工具 ----------

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// 行內 markdown（在已 escape 的字串上處理）：`code`、**粗體**、*斜體*、[文字](連結)、裸網址
function mdInline(e) {
  return e
    .replace(/`([^`\n]{1,200})`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]{1,200})\*\*/g, '<b>$1</b>')
    .replace(/\*([^*\n]{1,200})\*/g, '<i>$1</i>')
    .replace(/\[([^\]\n]{1,100})\]\((https?:\/\/[^)\s]{1,300})\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|[\s(（])((?:https?:\/\/)[^\s<>()&#]+[^\s<>().,!?&#])/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
}

// 區塊化（逐行解析）+ GFM 表格 + TeX + mermaid：
//   markdown 主體交給 marked（GFM 表格、autolink、清單等），
//   TeX（$$…$$ / \(…\) / \[…\] / $…$）在 parse 前用 token 保護，輸出成 .math-tex 待 KaTeX 渲染，
//   ```mermaid 圍欄輸出後由 decorateRich() 換成 mermaid 圖（函式庫按需動態載入）。
function renderMd(raw) {
  if (!(window.marked && window.DOMPurify)) return renderPlain(raw); // 函式庫還沒載入就先純文字
  const math = [];
  const stripDelims = (t) => (t.startsWith('$$') || t.startsWith('\\[') || t.startsWith('\\('))
    ? t.slice(2, -2) : t.slice(1, -1);
  const protect = raw.replace(
    /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^\s$][^$\n]*?[^\s$]\$|\$[^\s$]\$)/g,
    (m) => {
      math.push(m);
      // 區塊數學獨立成段，行內數學原地保持
      return (m.startsWith('$$') || m.startsWith('\\['))
        ? `\n\n@@MBMATH${math.length - 1}@@\n\n`
        : `@@MBMATH${math.length - 1}@@`;
    });
  let html = marked.parse(protect, { gfm: true, breaks: true });
  html = html.replace(/@@MBMATH(\d+)@@/g, (m, i) => {
    const t = math[Number(i)] || '';
    const display = t.startsWith('$$') || t.startsWith('\\[');
    const inner = esc(stripDelims(t).slice(0, 500));
    return display
      ? `<div class="math-tex math-display" data-disp="1">${inner}</div>`
      : `<span class="math-tex" data-disp="0">${inner}</span>`;
  });
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, ADD_ATTR: ['target', 'rel'] });
}

// 插入 DOM 後的富文本修飾：KaTeX 渲染數學式、mermaid 圖表按需載入並渲染
let mermaidLib = null;
function loadMermaid() {
  mermaidLib ||= new Promise((res) => {
    const s = document.createElement('script');
    s.src = 'vendor/mermaid.min.js';
    s.onload = () => {
      window.mermaid.initialize({ startOnLoad: false, theme: 'neutral' });
      res(window.mermaid);
    };
    s.onerror = () => res(null);
    document.head.appendChild(s);
  });
  return mermaidLib;
}
function decorateRich(root) {
  if (!root) return;
  if (!(window.marked && window.DOMPurify && window.katex)) {
    setTimeout(() => decorateRich(root), 200);
    return;
  }
  root.querySelectorAll('.math-tex').forEach((el) => {
    if (el.dataset.done) return;
    el.dataset.done = '1';
    try { window.katex.render(el.textContent, el, { displayMode: el.dataset.disp === '1', throwOnError: false }); }
    catch (e) { /* TeX 有錯就照原文顯示 */ }
  });
  const blocks = [...root.querySelectorAll('code.language-mermaid')];
  if (blocks.length) {
    const divs = blocks.map((c) => {
      const d = document.createElement('div');
      d.className = 'mermaid-source';
      d.textContent = c.textContent;
      c.closest('pre').replaceWith(d);
      return d;
    });
    loadMermaid().then((m) => {
      if (!m) return;
      m.run({ nodes: divs }).catch(() => { /* 失敗就維持原始碼顯示 */ });
    });
  }
}

// vendor 是 defer 載入、app.js 不是：首次渲染前等 marked/DOMPurify 就緒，
// 避免 API 先回來時 renderMd 退回純文字、之後也不會重畫（表格/標題全變原文）。
// 等不到（離線/載入失敗）就照舊純文字，不擋畫面。
function waitForMd(timeout = 5000) {
  if (window.marked && window.DOMPurify) return Promise.resolve(true);
  return new Promise((res) => {
    const t0 = Date.now();
    const tick = () => {
      if (window.marked && window.DOMPurify) res(true);
      else if (Date.now() - t0 > timeout) res(false);
      else setTimeout(tick, 50);
    };
    tick();
  });
}

// 純文字模式：保留換行；網址自動變連結（YouTube 之後再轉成嵌入影片），#標籤 一樣高亮
function renderPlain(text) {
  return esc(text)
    .split(/\n{2,}/)
    .map((b) => `<p>${mdInline(b.replace(/\n/g, '<br>'))}</p>`)
    .join('');
}

// 貼文文字渲染：markdown 或 純文字，兩種模式都保留換行；#標籤 高亮、影片/貼文網址嵌 iframe
function renderText(text) {
  const html = renderMd(text);
  // 只在標籤外處理（視覺起頭是行首、空白或前一個標籤的結尾 >），連結等屬性內不會中招
  const tagged = html.replace(/(^|[\s(（>])#([^\s#<>]{1,24})/g, (m, pre, t) => `${pre}<span class="post-tag" data-tag="${esc(t.toLowerCase())}">#${t}</span>`);
  return embedifyLinks(tagged);
}

// 影片/貼文網址 → 嵌入資訊（host + 路徑 + id 全白名單，避免任意 iframe 注入）
// kind: wide=16:9（YouTube/Vimeo/FB 影片）、portrait=直式（IG/Reels/FB reel）、post=貼文卡（Threads/X）
function embedInfo(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^www\.|^m\./, '');
  const path = u.pathname;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const id = u.searchParams.get('v')
      || (path.match(/^\/(?:shorts|live|embed)\/([\w-]{6,})/) || [])[1];
    if (id && /^[\w-]{6,}$/.test(id)) return { src: `https://www.youtube-nocookie.com/embed/${id}`, kind: 'wide' };
  } else if (host === 'youtu.be') {
    const id = path.slice(1).split('/')[0];
    if (/^[\w-]{6,}$/.test(id)) return { src: `https://www.youtube-nocookie.com/embed/${id}`, kind: 'wide' };
  } else if (host === 'vimeo.com') {
    const id = (path.match(/^\/(\d+)/) || [])[1];
    if (id) return { src: `https://player.vimeo.com/video/${id}`, kind: 'wide' };
  } else if (host === 'facebook.com' || host === 'fb.watch') {
    // watch?v=、{page}/videos/{id}、reel/{id}、fb.watch/{code} → 官方 video plugin
    const ok = host === 'fb.watch'
      ? /^\/[A-Za-z0-9_-]+\/?$/.test(path)
      : (path === '/watch' && /^\d+$/.test(u.searchParams.get('v') || ''))
        || /^\/[\w.-]+\/videos\/(?:[^/]+\/)?\d+\/?$/.test(path)
        || /^\/reel\/\d+\/?$/.test(path)
        || /^\/share\/[vr]\/[A-Za-z0-9_-]+\/?$/.test(path);
    if (ok) {
      const href = encodeURIComponent(url);
      return { site: 'Facebook', src: `https://www.facebook.com/plugins/video.php?href=${href}&show_text=false`, kind: /^\/reel\//.test(path) ? 'portrait' : 'wide' };
    }
  } else if (host === 'instagram.com') {
    const m = path.match(/^\/(p|reel|reels)\/([A-Za-z0-9_-]+)\/?$/);
    if (m) return { site: 'Instagram', src: `https://www.instagram.com/${m[1] === 'p' ? 'p' : 'reel'}/${m[2]}/embed`, kind: 'portrait' };
  } else if (host === 'threads.net' || host === 'threads.com') {
    const m = path.match(/^\/@([A-Za-z0-9._]+)\/post\/([A-Za-z0-9_-]+)\/?$/);
    if (m) return { site: 'Threads', src: `https://www.threads.net/@${m[1]}/post/${m[2]}/embed`, kind: 'post' };
  } else if (host === 'x.com' || host === 'twitter.com') {
    const m = path.match(/^\/[A-Za-z0-9_]+\/status\/(\d+)\/?$/);
    if (m) return { site: 'X', src: `https://platform.twitter.com/embed/Tweet.html?id=${m[1]}`, kind: 'post' };
  }
  return null;
}

function embedFrame(info, title, origUrl) {
  const cls = info.kind === 'wide' ? 'embed' : `embed embed-${info.kind}`;
  const frame = `<div class="${cls}"><iframe src="${esc(info.src)}" loading="lazy" allowfullscreen
    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
    referrerpolicy="strict-origin-when-cross-origin" title="${esc(title || t('內嵌影片'))}"></iframe></div>`;
  // 社群平台可能擋嵌入（權利/隱私），下方固定給原站開啟連結
  if (info.site && origUrl) {
    return `${frame}<div class="embed-open"><a href="${esc(origUrl)}" target="_blank" rel="noopener">${t('在 {site} 開啟 ↗', { site: info.site })}</a></div>`;
  }
  return frame;
}

// 內文網址轉嵌入：markdown 連結與裸網址（autolink 後都是 <a>）都處理。
// 在 DOMPurify sanitize 之後才插入 iframe，所以使用者自己寫的 iframe 會被洗掉、
// 只有這裡依白名單產生的 iframe 進得來。一般連結 embedInfo 回 null 就不動。
function embedifyLinks(html) {
  return html.replace(/<a href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g,
    (m, href, label) => {
      const url = href.replace(/&amp;/g, '&');
      const info = embedInfo(url);
      if (!info) return m;
      const frame = embedFrame(info, url, url);
      // 連結文字就是網址本身 → 直接換成嵌入；自訂文字 → 保留連結、嵌入接在後面
      const text = label.replace(/<[^>]+>/g, '').trim();
      return (text === url || text === href) ? frame : `${m}${frame}`;
    });
}

const avatarInitial = (name) => esc(((name || '?').match(/[a-z0-9]/i) || [])[0] || '?').toUpperCase();

function timeAgo(iso) {
  const s = (Date.now() - new Date(iso.replace(' ', 'T') + 'Z').getTime()) / 1000;
  if (s < 60) return t('剛剛');
  if (s < 3600) return t('{n} 分鐘', { n: s / 60 | 0 });
  if (s < 86400) return t('{n} 小時', { n: s / 3600 | 0 });
  if (s < 86400 * 7) return t('{n} 天', { n: s / 86400 | 0 });
  return (iso || '').slice(0, 10);
}

// ---------- 貼文渲染 ----------


// 完整模式與詳情 popup：影片/貼文網址直接內嵌（YouTube/Vimeo/FB/IG/Threads/X/mp4・webm）
// 簡潔模式點行開詳情 popup，popup 走同一條 postHTML(forceFull) 所以一樣能播。
function embedHTML(url) {
  if (!url) return '';
  const info = embedInfo(url);
  if (info) return embedFrame(info, '', url);
  let u;
  try { u = new URL(url); } catch { return ''; }
  if (/\.(mp4|webm)(\?|$)/i.test(u.pathname)) {
    return `<video class="post-video" src="${esc(url)}" controls preload="metadata"></video>`;
  }
  return '';
}

function postHTML(p, forceFull) {
  if (state.display === 'compact' && forceFull !== true) {
    const label = p.title || p.url || (p.text || p.quote || '').split('\n')[0] || t('（無標題）');
    return `
  <article class="post compact" data-id="${p.id}" data-open-post="${p.id}" title="${esc(label)}">
    <span class="compact-title">${esc(label)}${(p.tags || []).map((t) => ` <span class="post-tag" data-tag="${esc(t)}">#${esc(t)}</span>`).join('')}</span>
    <span class="post-time">${esc(p.author.display_name || p.author.name)} · ${timeAgo(p.createdAt)}</span>
    <span class="kind-badge ${p.visibility}">${VISIBILITY_LABEL[p.visibility] || VISIBILITY_LABEL.public}</span>
  </article>`;
  }
  const likeBtn = `
    <button class="act like ${p.likedByMe ? 'on' : ''}" data-post-act="like"
      data-id="${p.id}" data-liked="${p.likedByMe ? 1 : 0}">
      ♥ ${p.likes}</button>`;
  const avatar = p.author.avatar_url
    ? `<img class="avatar avatar-img" src="${esc(p.author.avatar_url)}" alt="" data-open-user="${esc(p.author.name)}">`
    : `<span class="avatar" data-open-user="${esc(p.author.name)}">${avatarInitial(p.author.name)}</span>`;
  const postTitle = p.title && p.title !== p.url
    ? `<div class="post-title" data-open-post="${p.id}">${esc(p.title)}</div>` : '';
  const linkCard = p.url ? `
    <a class="link-card" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">
      ${p.title && p.title !== p.url ? '' : `<span class="link-title">${esc(p.url)}</span>`}
      <span class="link-url">${esc(p.url)}</span>
    </a>` : '';
  const quote = p.quote ? `<blockquote class="clip-quote post-text">${renderText(p.quote)}</blockquote>` : '';
  return `
  <article class="post" data-id="${p.id}">
    <div class="post-head">
      ${avatar}
      <span class="post-user" data-open-user="${esc(p.author.name)}">${esc(p.author.display_name || p.author.name)}</span>
      <span class="kind-badge ${p.visibility}">${VISIBILITY_LABEL[p.visibility] || VISIBILITY_LABEL.public}</span>
      <span class="post-time">${timeAgo(p.createdAt)}</span>
    </div>
    ${postTitle}
    ${linkCard}
    ${embedHTML(p.url)}
    ${quote}
    ${p.text ? `<div class="post-text" data-open-post="${p.id}">${renderText(p.text)}</div>` : ''}
    ${p.image ? `<img class="post-image" src="${esc(p.image)}" loading="lazy" alt="${t('截圖/貼圖')}" data-open-post="${p.id}">` : ''}
    <div class="post-actions">
      ${likeBtn}
      <button class="act" data-open-post="${p.id}">💬 ${p.comments}</button>
      ${p.url ? `<button class="act" data-copy-url="${esc(p.url)}">${t('複製網址')}</button>` : ''}
      ${p.mine ? `<select class="act move-select" data-move-select="${p.id}" aria-label="${t('可見範圍')}">${['public', 'followers', 'private']
        .map((v) => `<option value="${v}"${v === p.visibility ? ' selected' : ''}>${VISIBILITY_LABEL[v]}</option>`).join('')}</select>` : ''}
      ${p.mine ? `<button class="act del" data-post-act="del" data-id="${p.id}">${t('刪除')}</button>` : ''}
    </div>
  </article>`;
}

function renderFeed(res) {
  const feed = $('feed');
  if (!state.cursor) feed.innerHTML = '';
  if (!res.posts.length && !state.cursor) {
    feed.innerHTML = `<div class="empty">${{ following: t('還沒追蹤任何人，去公開廣場點別人的名字追蹤吧！'), followers: t('追蹤者區還沒有貼文。你追蹤的人發「追蹤者可見」的貼文會出現在這裡；你也可以在這區發文給追蹤你的人看。'), private: t('私人區是空的。用 Chrome extension 或上方 ＋ 把書籤、區塊、截圖收進來，只有你看得到。'), hot: t('今天還沒有人被按讚。') }[state.tab] || t('還沒有任何筆記，發第一篇吧！')}</div>`;
  }
  feed.insertAdjacentHTML('beforeend', res.posts.map(postHTML).join(''));
  decorateRich($('feed'));
  state.cursor = res.nextCursor;
  $('feed-more').hidden = !res.nextCursor;
}

async function loadFeed(reset = true) {
  if (reset) state.cursor = null;
  const mdReady = waitForMd();
  const res = await api(`/api/feed?tab=${state.tab}${state.cursor ? `&cursor=${state.cursor}` : ''}${state.query ? `&q=${encodeURIComponent(state.query)}` : ''}`);
  await mdReady;
  renderFeed(res);
}

function switchTab(tab) {
  state.tab = tab;
  resetTagBar(); // 切換分頁/區域時標籤列回到前 12、清空標籤搜尋
  document.querySelectorAll('.tab[data-tab]').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === tab));
  $('feed').innerHTML = `<div class="empty">${t('載入中…')}</div>`;
  loadFeed().catch((e) => { $('feed').innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
}

const TAG_BAR_LIMIT = 12; // 標籤列預設只顯示篇數前 12，其餘收進「更多標籤」
function resetTagBar() { state.tagExpanded = false; state.tagFilter = ''; }
function renderTagBar() {
  const bar = $('tag-bar');
  const tags = state.tagList;
  if (!tags.length) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  const selected = state.query.startsWith('#') ? state.query.slice(1).toLowerCase() : null;
  const allChip = `<button class="tag-chip tag-all ${selected ? '' : 'active'}" data-tag-all>${t('全部')}</button>`;
  const chip = ({ tag, n }, hidden = false) =>
    `<button class="tag-chip ${selected === tag.toLowerCase() ? 'active' : ''}" data-tag="${esc(tag)}"${hidden ? ' hidden' : ''}>#${esc(tag)} <span>${n}</span></button>`;
  if (!state.tagExpanded) {
    let shown = tags.slice(0, TAG_BAR_LIMIT);
    const sel = selected && tags.find(({ tag }) => tag.toLowerCase() === selected);
    if (sel && !shown.includes(sel)) shown = [sel, ...shown]; // 選中的不在前 12 也要看得到
    bar.innerHTML = allChip + shown.map((x) => chip(x)).join('')
      + (tags.length > TAG_BAR_LIMIT
        ? `<button class="tag-chip tag-more" data-tag-more>${t('更多標籤 ▾（共 {n}）', { n: tags.length })}</button>` : '');
    return;
  }
  const f = state.tagFilter.trim().replace(/^#/, '').toLowerCase();
  const match = (tag) => !f || tag.toLowerCase().includes(f);
  bar.innerHTML = allChip + `<input class="tag-search" type="search" placeholder="${esc(t('搜尋標籤…'))}" value="${esc(state.tagFilter)}" aria-label="${esc(t('搜尋標籤…'))}">`
    + tags.map((x) => chip(x, !match(x.tag))).join('')
    + `<span class="tag-none" ${tags.some(({ tag }) => match(tag)) ? 'hidden' : ''}>${t('沒有符合的標籤')}</span>`
    + `<button class="tag-chip tag-more" data-tag-less>${t('收起 ▴')}</button>`;
}
async function loadTagBar() {
  try {
    const { tags } = await api(`/api/tags?zone=${state.zone}`);
    state.tagList = tags;
    renderTagBar();
  } catch { $('tag-bar').hidden = true; }
}
function filterByTag(tag) {
  const q = `#${tag}`;
  state.query = state.query === q ? '' : q;
  $('search-input').value = state.query;
  renderTagBar();
  loadFeed().catch((e) => { $('feed').innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
}

const ZONE_DEFAULT_TAB = { plaza: 'recommend', followers: 'followers', private: 'private' };
function switchZone(zone) {
  if (zone !== 'plaza' && !state.me) { $('zone-select').value = state.zone; showAuth(); return; }
  state.zone = zone;
  $('zone-select').value = zone;
  document.querySelectorAll('.tab[data-zone]').forEach((b) => { b.hidden = b.dataset.zone !== zone; });
  loadTagBar();
  switchTab(ZONE_DEFAULT_TAB[zone]);
}

// ---------- 發文 ----------

const composeMax = () => (state.me && state.me.limits ? state.me.limits.maxBytes : 1024);

function composeCount() {
  const enc = new TextEncoder();
  const n = enc.encode($('compose-text').value).length
    + enc.encode($('compose-title').value).length
    + enc.encode($('compose-quote').value).length;
  const remain = composeMax() - n;
  const over = remain < 0;
  $('compose-count').textContent = over
    ? t('{remain} bytes（要刪掉 {over} bytes）', { remain, over: -remain })
    : t('還可輸入 {remain} bytes', { remain });
  $('compose-count').classList.toggle('over', over);
  $('compose-go').disabled = over;
}

const openCompose = (prefill = {}) => {
  if (!state.me) { showAuth(); return; }
  $('compose-visibility').value = prefill.visibility || 'private'; // 預設私人
  $('compose-title').value = prefill.title || '';
  $('compose-url').value = prefill.url || '';
  $('compose-quote').value = prefill.quote || '';
  $('compose-text').value = prefill.text || '';
  $('compose-msg').textContent = '';
  setComposeImage(prefill.image || '');
  $('compose-modal').hidden = false;
  loadComposeTags();
  composeCount();
  $('compose-text').focus();
};
// 關閉視窗時停掉裡面的影片：iframe 清 src、<video> pause，避免聲音繼續
function stopMedia(root) {
  if (!root) return;
  root.querySelectorAll('iframe').forEach((f) => { f.src = 'about:blank'; });
  root.querySelectorAll('video').forEach((v) => { v.pause(); });
}
const closeCompose = () => { stopMedia($('compose-modal')); $('compose-modal').hidden = true; };
async function loadComposeTags() {
  const box = $('compose-tags');
  try {
    const { tags } = await api('/api/tags?zone=private');
    if (!tags.length) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `<span class="muted">${t('常用標籤：')}</span>` + tags.slice(0, 12).map(({ tag }) =>
      `<button type="button" class="tag-chip" data-compose-tag="${esc(tag)}">#${esc(tag)}</button>`).join('');
  } catch { box.hidden = true; }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-compose-tag]');
  if (!b) return;
  const ta = $('compose-text');
  const tag = `#${b.dataset.composeTag}`;
  if (!ta.value.includes(tag)) ta.value = `${ta.value.trim()} ${tag} `.trimStart();
  composeCount();
  ta.focus();
});

// ---------- 發文圖片（剪貼簿 ⌘V / 拖放 / 選圖）----------

function setComposeImage(url) {
  state.composeImage = url;
  $('compose-image').hidden = !url;
  if (url) $('compose-image-preview').src = url;
  $('compose-msg').textContent = url ? '' : $('compose-msg').textContent;
}

async function sendImage(file) {
  if (!IMAGE_TYPES_OK.includes(file.type)) { $('compose-msg').textContent = t('只支援 jpeg / png / webp / gif'); return; }
  if (file.size > 5 * 1024 * 1024) { $('compose-msg').textContent = t('圖片最大 5MB'); return; }
  const fd = new FormData();
  fd.append('image', file);
  try {
    const { url } = await api('/api/upload', { method: 'POST', body: fd });
    setComposeImage(url);
  } catch (e) { $('compose-msg').textContent = e.message; }
}

const IMAGE_TYPES_OK = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

async function sendPost() {
  const text = $('compose-text').value;
  const url = $('compose-url').value.trim();
  const quote = $('compose-quote').value.trim();
  if (new TextEncoder().encode(text).length > composeMax()) { toast(t('超過長度限制 {max} bytes', { max: composeMax() })); return; }
  if (!text.trim() && !url && !quote && !state.composeImage) {
    $('compose-msg').textContent = t('寫點內容，或附上網址/區塊/截圖');
    return;
  }
  try {
    await api('/api/posts', {
      method: 'POST',
      body: JSON.stringify({
        visibility: $('compose-visibility').value,
        title: $('compose-title').value.trim(),
        url, quote, text,
        image: state.composeImage || '',
      }),
    });
    const vis = $('compose-visibility').value;
    closeCompose();
    switchZone({ public: 'plaza', followers: 'followers', private: 'private' }[vis] || 'plaza');
  } catch (e) { $('compose-msg').textContent = e.message; }
}

// ---------- 貼文詳情 ----------

// 深連結 ?post={id}：開啟詳情寫入網址、關閉移除，方便複製分享
function syncPostParam(id) {
  const u = new URL(location.href);
  if (id) u.searchParams.set('post', id); else u.searchParams.delete('post');
  history.replaceState(null, '', u.pathname + u.search + u.hash);
}

async function openPost(id) {
  state.postId = id;
  syncPostParam(id);
  $('post-modal').hidden = false;
  $('comment-input').focus();
  const ok = await refreshPost();
  // 深連結指向不存在/無權限的貼文（API 404）：不開詳情、清掉參數
  if (!ok && state.postId === id) closePost();
}

async function refreshPost() {
  try {
    const mdReady = waitForMd();
    const { post, comments, views } = await api(`/api/posts/${state.postId}`);
    await mdReady;
    $('post-detail').innerHTML = `
      ${postHTML(post, true)}
      <div class="post-time">${t('{n} 次瀏覽', { n: views })}</div>
      ${comments.map((c) => `
        <div class="comment">
          <div class="comment-head">
            <span class="comment-user" data-open-user="${esc(c.name)}">${esc(c.name)}</span>
            <span class="post-time">${timeAgo(c.created_at)}</span>
            ${c.mine ? `<button class="del" data-comment-del="${c.id}">${t('刪除')}</button>` : ''}
          </div>
          <div class="post-text" style="font-size:14px">${renderText(c.text)}</div>
        </div>`).join('')}`;
    decorateRich($('post-detail'));
    return true;
  } catch (e) {
    $('post-detail').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    return false;
  }
}

const closePost = () => { stopMedia($('post-modal')); $('post-modal').hidden = true; state.postId = null; syncPostParam(null); };

async function sendComment() {
  const text = $('comment-input').value.trim();
  if (!text || !state.postId) return;
  try {
    await api(`/api/posts/${state.postId}/comments`, { method: 'POST', body: JSON.stringify({ text }) });
    $('comment-input').value = '';
    await refreshPost();
  } catch (e) { $('post-detail').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

// ---------- 個人頁 ----------

async function openProfile(name) {
  state.profileName = name;
  $('profile-modal').hidden = false;
  $('profile-body').innerHTML = `<div class="empty">${t('載入中…')}</div>`;
  try {
    const mdReady = waitForMd();
    const { user, followers, following, meFollows, isMe, posts } = await api(`/api/u/${encodeURIComponent(name)}`);
    await mdReady;
    $('profile-body').innerHTML = `
      <div class="profile-head">
        ${user.avatar_url ? `<img class="avatar avatar-img big" src="${esc(user.avatar_url)}" alt="">` : `<div class="avatar">${avatarInitial(user.name)}</div>`}
        <div class="profile-name">${esc(user.display_name || user.name)} <span class="post-time">@${esc(user.name)}</span></div>
        ${user.bio ? `<div class="profile-bio post-text">${renderText(user.bio)}</div>`
          : isMe ? `<div class="profile-bio profile-bio-empty">${t('還沒有基本資料，寫一點介紹自己吧。')}</div>` : ''}
        ${isMe ? `<div class="profile-bio-status">${user.bio_public ? t('🌐 基本資料公開中') : t('🔒 基本資料不公開（只有你看得到）')}</div>
        <div class="profile-actions"><button class="ghost dm-profile-btn" id="bio-edit-btn">${t('編輯基本資料')}</button></div>` : ''}
        <div class="profile-stats">
          <span>${t('追蹤者 {n}', { n: followers })}</span><span>${t('追蹤中 {n}', { n: following })}</span><span>${t('筆記 {n}', { n: posts.length })}</span>
        </div>
        ${!isMe ? `<div class="profile-actions"><button class="primary" id="follow-btn" data-follow="${user.id}" data-following="${meFollows ? 1 : 0}">${meFollows ? t('已追蹤（可看追蹤者區）・取消追蹤') : t('追蹤（可看追蹤者區）')}</button><button class="ghost dm-profile-btn" data-dm-user="${esc(user.name)}">${t('傳私訊')}</button></div>` : ''}
      </div>
      ${posts.map(postHTML).join('') || `<div class="empty">${t('還沒有任何筆記。')}</div>`}`;
    decorateRich($('profile-body'));
    state.profileData = { user, isMe };
  } catch (e) {
    $('profile-body').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ---------- 編輯基本資料（bio）----------

function bioCount() {
  const n = new TextEncoder().encode($('bio-text').value).length;
  const remain = composeMax() - n;
  const over = remain < 0;
  $('bio-count').textContent = over
    ? t('{remain} bytes（要刪掉 {over} bytes）', { remain, over: -remain })
    : t('還可輸入 {remain} bytes', { remain });
  $('bio-count').classList.toggle('over', over);
  $('bio-save').disabled = over;
}
function openBioEdit() {
  const data = state.profileData;
  if (!data || !data.isMe) return;
  $('bio-text').value = data.user.bio || '';
  $('bio-visibility').value = data.user.bio_public ? 'public' : 'private';
  $('bio-msg').textContent = '';
  $('bio-modal').hidden = false;
  bioCount();
  $('bio-text').focus();
}
const closeBioEdit = () => { $('bio-modal').hidden = true; };
async function saveBio() {
  $('bio-msg').textContent = '';
  try {
    const { bio, bioPublic } = await api('/api/me/bio', {
      method: 'PATCH',
      body: JSON.stringify({ bio: $('bio-text').value, bioPublic: $('bio-visibility').value === 'public' }),
    });
    if (state.profileData) {
      state.profileData.user.bio = bio;
      state.profileData.user.bio_public = bioPublic ? 1 : 0;
    }
    if (state.me && state.me.user) {
      state.me.user.bio = bio;
      state.me.user.bio_public = bioPublic ? 1 : 0;
    }
    closeBioEdit();
    if (state.profileName) openProfile(state.profileName); // 即時更新個人頁顯示
  } catch (e) { $('bio-msg').textContent = e.message; }
}

// ---------- 私訊（DM）----------

function setDmBadge(n) {
  const badge = $('dm-badge');
  badge.hidden = !n;
  badge.textContent = n > 99 ? '99+' : String(n || '');
}
async function refreshUnread() {
  if (!state.me) { setDmBadge(0); return; }
  try { setDmBadge((await api('/api/messages/unread')).unread); } catch { /* 離線就先不更新 */ }
}
let dmPollTimer = null;
function startDmPoll() {
  if (dmPollTimer) return;
  dmPollTimer = setInterval(refreshUnread, 60_000);
}
async function loadDmList() {
  const box = $('dm-list');
  try {
    const { conversations } = await api('/api/messages');
    if (!conversations.length) {
      box.innerHTML = `<div class="empty dm-empty">${t('還沒有私訊，去別人的個人頁傳一則吧！')}</div>`;
      return;
    }
    box.innerHTML = conversations.map((c) => `
      <button class="dm-conv ${c.user.name === state.dmName ? 'active' : ''}" data-dm-user="${esc(c.user.name)}">
        ${c.user.avatar_url ? `<img class="avatar avatar-img" src="${esc(c.user.avatar_url)}" alt="">` : `<span class="avatar">${avatarInitial(c.user.name)}</span>`}
        <span class="dm-conv-main">
          <span class="dm-conv-name">${esc(c.user.display_name || c.user.name)} <span class="post-time">@${esc(c.user.name)}</span></span>
          <span class="dm-conv-last">${esc(c.lastText)}</span>
        </span>
        <span class="dm-conv-meta"><span class="post-time">${timeAgo(c.lastAt)}</span>${c.unread ? `<span class="dm-badge">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}</span>
      </button>`).join('');
  } catch (e) {
    box.innerHTML = `<div class="empty dm-empty">${esc(e.message)}</div>`;
  }
}
function dmBubble(m) {
  const mine = state.me && m.senderId === state.me.user.id;
  return `<div class="dm-msg ${mine ? 'mine' : 'theirs'}"><div class="dm-bubble">${esc(m.text)}</div><div class="dm-msg-time">${timeAgo(m.createdAt)}</div></div>`;
}
async function openDmThread(name) {
  state.dmName = name;
  $('dm-error').textContent = '';
  $('dm-thread-head').textContent = `@${name}`;
  $('dm-messages').innerHTML = `<div class="empty dm-empty">${t('載入中…')}</div>`;
  $('dm-input').disabled = true;
  $('dm-send').disabled = true;
  try {
    const { user, messages } = await api(`/api/messages/${encodeURIComponent(name)}`);
    $('dm-thread-head').textContent = `${user.display_name || user.name} @${user.name}`;
    $('dm-messages').innerHTML = messages.map(dmBubble).join('')
      || `<div class="empty dm-empty">${t('還沒有訊息，傳第一則吧！')}</div>`;
    $('dm-messages').scrollTop = $('dm-messages').scrollHeight;
    $('dm-input').disabled = false;
    $('dm-send').disabled = false;
    $('dm-input').focus();
  } catch (e) {
    $('dm-messages').innerHTML = `<div class="empty dm-empty">${esc(e.message)}</div>`;
  }
  refreshUnread();
  loadDmList();
}
async function openDm(name) {
  if (!state.me) { showAuth(); return; }
  $('dm-modal').hidden = false;
  if (name) {
    await openDmThread(name);
  } else {
    state.dmName = null;
    $('dm-thread-head').textContent = '';
    $('dm-messages').innerHTML = `<div class="empty dm-empty">${t('選擇一個對話')}</div>`;
    $('dm-input').disabled = true;
    $('dm-send').disabled = true;
    await loadDmList();
  }
}
const closeDm = () => { $('dm-modal').hidden = true; };
async function sendDm() {
  const input = $('dm-input');
  const text = input.value.trim();
  if (!text || !state.dmName) return;
  $('dm-error').textContent = '';
  try {
    const { message } = await api(`/api/messages/${encodeURIComponent(state.dmName)}`, {
      method: 'POST', body: JSON.stringify({ text }),
    });
    const box = $('dm-messages');
    if (box.querySelector('.empty')) box.innerHTML = '';
    box.insertAdjacentHTML('beforeend', dmBubble(message));
    box.scrollTop = box.scrollHeight;
    input.value = '';
    input.focus();
    loadDmList();
  } catch (e) { $('dm-error').textContent = e.message; }
}

// ---------- 事件 ----------

document.body.addEventListener('click', async (ev) => {
  const el = ev.target;

  const dmBtn = el.closest('[data-dm-user]');
  if (dmBtn) { ev.stopPropagation(); closePost(); stopMedia($('profile-modal')); $('profile-modal').hidden = true; return openDm(dmBtn.dataset.dmUser); }

  const openUser = el.closest('[data-open-user]');
  if (openUser) { ev.stopPropagation(); closePost(); return openProfile(openUser.dataset.openUser); }

  if (el.closest('[data-tag-more]')) {
    state.tagExpanded = true;
    renderTagBar();
    const inp = $('tag-bar').querySelector('.tag-search');
    if (inp) inp.focus();
    return;
  }
  if (el.closest('[data-tag-less]')) { resetTagBar(); renderTagBar(); return; }

  if (el.closest('[data-tag-all]')) {
    ev.stopPropagation();
    state.query = '';
    $('search-input').value = '';
    renderTagBar();
    loadFeed().catch((e) => { $('feed').innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
    return;
  }

  const tagEl = el.closest('[data-tag]');
  if (tagEl) { ev.stopPropagation(); closePost(); closeProfile(); return filterByTag(tagEl.dataset.tag); }

  const openPostEl = el.closest('[data-open-post]');
  if (openPostEl) { ev.stopPropagation(); return openPost(Number(openPostEl.dataset.openPost)); }

  const copyBtn = el.closest('[data-copy-url]');
  if (copyBtn) {
    ev.stopPropagation();
    try { await navigator.clipboard.writeText(copyBtn.dataset.copyUrl); copyBtn.textContent = t('已複製'); }
    catch { prompt(t('複製這個網址'), copyBtn.dataset.copyUrl); }
    return;
  }

  const act = el.closest('[data-post-act]');
  if (act) {
    const id = act.dataset.id;
    ev.stopPropagation();
    if (act.dataset.postAct === 'like') {
      try {
        const { liked, likes } = await api(`/api/posts/${id}/like`, { method: 'POST' });
        act.dataset.liked = liked ? 1 : 0;
        act.classList.toggle('on', liked);
        act.textContent = `♥ ${likes}`;
      } catch (e) { alert(e.message); }
    }
    if (act.dataset.postAct === 'del') {
      if (!confirm(t('刪掉這篇筆記？'))) return;
      act.textContent = t('刪除中…');
      try {
        await api(`/api/posts/${id}`, { method: 'DELETE' });
        closePost(); // 詳情視窗開著就自動關閉
        if (state.profileName) openProfile(state.profileName);
        loadFeed();
      } catch (e) { alert(e.message); }
    }
    return;
  }

  const cd = el.closest('[data-comment-del]');
  if (cd) { await api(`/api/comments/${cd.dataset.commentDel}`, { method: 'DELETE' }); return refreshPost(); }

  const fb = el.closest('[data-follow]');
  if (fb) {
    const { following } = await api(`/api/follow/${fb.dataset.follow}`, { method: 'POST' });
    fb.textContent = following ? t('已追蹤（可看追蹤者區）・取消追蹤') : t('追蹤（可看追蹤者區）');
    return;
  }
});

document.body.addEventListener('change', async (ev) => {
  const sel = ev.target.closest('[data-move-select]');
  if (!sel) return;
  try {
    await api(`/api/posts/${sel.dataset.moveSelect}/visibility`, {
      method: 'PATCH', body: JSON.stringify({ visibility: sel.value }),
    });
    if (state.postId) refreshPost();
    if (state.profileName) openProfile(state.profileName);
    loadFeed();
  } catch (e) { alert(e.message); loadFeed(); }
});

// 標籤搜尋即時過濾：只切換 chip 顯示，不重繪以免輸入框失焦
document.body.addEventListener('input', (ev) => {
  if (!ev.target.classList || !ev.target.classList.contains('tag-search')) return;
  state.tagFilter = ev.target.value;
  const f = state.tagFilter.trim().replace(/^#/, '').toLowerCase();
  let any = false;
  $('tag-bar').querySelectorAll('.tag-chip[data-tag]').forEach((c) => {
    const show = !f || c.dataset.tag.toLowerCase().includes(f);
    c.hidden = !show;
    if (show) any = true;
  });
  const none = $('tag-bar').querySelector('.tag-none');
  if (none) none.hidden = any;
});

document.querySelectorAll('.tab[data-tab]').forEach((b) =>
  b.addEventListener('click', () => switchTab(b.dataset.tab)));
$('zone-select').addEventListener('change', (e) => switchZone(e.target.value));
$('feed-more').addEventListener('click', () => loadFeed(false));

// ---------- 顯示模式（簡潔 / 完整）單鈕切換 ----------

function setDisplay(display) {
  state.display = display;
  localStorage.setItem('displayMode', display);
  $('mode-toggle').textContent = display === 'compact' ? t('簡潔') : t('完整');
  loadFeed();
  if (state.profileName) openProfile(state.profileName);
}
$('mode-toggle').addEventListener('click', () =>
  setDisplay(state.display === 'compact' ? 'full' : 'compact'));
$('compose-btn').addEventListener('click', () => openCompose());
$('compose-cancel').addEventListener('click', closeCompose);
$('compose-go').addEventListener('click', sendPost);
$('comment-send').addEventListener('click', sendComment);
$('comment-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendComment(); });
$('compose-text').addEventListener('input', composeCount);
$('compose-title').addEventListener('input', composeCount);
$('compose-quote').addEventListener('input', composeCount);
// 剪貼簿貼圖：⌘V 含圖片檔就直接上傳當貼文圖片
$('compose-text').addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items || [])].find((it) => IMAGE_TYPES_OK.includes(it.type));
  if (!item) return; // 文字照常貼上
  e.preventDefault();
  sendImage(item.getAsFile());
});
$('compose-modal').addEventListener('dragover', (e) => e.preventDefault());
$('compose-modal').addEventListener('drop', (e) => {
  e.preventDefault();
  const file = [...(e.dataTransfer?.files || [])].find((f) => IMAGE_TYPES_OK.includes(f.type));
  if (file) sendImage(file);
});
$('compose-pick').addEventListener('click', () => $('compose-file').click());
$('compose-file').addEventListener('change', () => { if ($('compose-file').files[0]) sendImage($('compose-file').files[0]); $('compose-file').value = ''; });
$('compose-image-remove').addEventListener('click', () => setComposeImage(''));
$('h-dm').addEventListener('click', () => openDm());
$('dm-close').addEventListener('click', closeDm);
$('dm-send').addEventListener('click', sendDm);
$('dm-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) sendDm(); });
$('post-close').addEventListener('click', closePost);
const closeProfile = () => { stopMedia($('profile-modal')); $('profile-modal').hidden = true; state.profileName = null; };
$('profile-close').addEventListener('click', closeProfile);
document.body.addEventListener('click', (e) => {
  if (e.target.closest('#bio-edit-btn')) openBioEdit();
});
$('bio-text').addEventListener('input', bioCount);
$('bio-save').addEventListener('click', saveBio);
$('bio-cancel').addEventListener('click', closeBioEdit);
$('bio-close').addEventListener('click', closeBioEdit);
[$('compose-modal'), $('post-modal'), $('profile-modal'), $('dm-modal'), $('bio-modal')].forEach((m) =>
  m.addEventListener('click', (e) => {
    if (e.target !== m) return;
    if (m === $('post-modal')) { closePost(); return; }
    stopMedia(m); m.hidden = true; if (m === $('profile-modal')) state.profileName = null;
  }));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeCompose(); closePost(); closeProfile(); closeDm(); closeBioEdit(); }
});

// ---------- 帳號 ----------

let authMode = 'login';
function setAuthMode(m) {
  authMode = m;
  $('a-name-row').hidden = m !== 'signup';
  $('a-go').textContent = m === 'login' ? t('登入') : t('註冊');
  $('a-switch-text').textContent = m === 'login' ? t('還沒有帳號？') : t('已經有帳號了？');
  $('a-switch').textContent = m === 'login' ? t('註冊') : t('登入');
  $('a-msg').textContent = '';
}

async function doAuth() {
  $('a-msg').textContent = '';
  const body = { email: $('a-email').value, password: $('a-pass').value };
  if (authMode === 'signup') body.name = $('a-name').value;
  try {
    await api(`/api/${authMode}`, { method: 'POST', body: JSON.stringify(body) });
    await enter();
  } catch (e) { $('a-msg').textContent = e.message; }
}

const pageParams = new URLSearchParams(location.search);
function nextPath() {
  const next = pageParams.get('next') || '';
  return (next.startsWith('/') && !next.startsWith('//')) ? next : '';
}
function showAuth() {
  $('view-auth').hidden = false;
  $('view-app').hidden = true;
}
async function loadProviders() {
  try {
    const providers = await api('/api/auth/providers');
    const next = nextPath();
    const suffix = next ? `?next=${encodeURIComponent(next)}` : '';
    if (providers.google) {
      $('a-google').disabled = false;
      $('a-google').textContent = t('用 Google 登入');
      $('a-google').onclick = () => { location.href = `/auth/google${suffix}`; };
    }
    if (providers.github) {
      $('a-github').disabled = false;
      $('a-github').textContent = t('用 GitHub 登入');
      $('a-github').onclick = () => { location.href = `/auth/github${suffix}`; };
    }
  } catch { /* 沒有 OAuth 設定就只顯示 email 登入 */ }
}

function sharePrefill() {
  const url = pageParams.get('url') || '';
  const title = pageParams.get('title') || '';
  const text = pageParams.get('text') || '';
  const compose = pageParams.get('compose') || '';
  if (url || title || text) {
    // PWA share target 有時把網址放在 text 裡
    const urlInText = !url && /^https?:\/\/\S+$/.test(text.trim()) ? text.trim() : '';
    return { title, url: url || urlInText, text: urlInText ? '' : text };
  }
  if (compose) return {};
  return null;
}

async function enter() {
  loadProviders();
  try {
    const data = await api('/api/me');
    state.me = data && data.user ? data : null;
  } catch {
    state.me = null;
  }
  const next = nextPath();
  if (state.me && next) { location.href = next; return; } // OAuth 授權頁回跳
  const prefill = sharePrefill();
  if (!state.me && (next || prefill)) { showAuth(); return; }
  $('view-auth').hidden = true;
  $('view-app').hidden = false;
  $('h-user').textContent = state.me ? `@${state.me.user.name}` : '';
  $('h-user').onclick = state.me ? () => openProfile(state.me.user.name) : null;
  $('h-login').hidden = Boolean(state.me);
  $('h-logout').hidden = !state.me;
  if ($('h-admin')) $('h-admin').hidden = !(state.me && state.me.limits && state.me.limits.isAdmin);
  $('h-dm').hidden = !state.me;
  if (state.me) { refreshUnread(); startDmPoll(); } else setDmBadge(0);
  switchZone('plaza');
  if (prefill && state.me) openCompose(prefill);
  const postParam = pageParams.get('post') || '';
  if (/^\d+$/.test(postParam)) openPost(Number(postParam));
  else if (postParam) syncPostParam(null); // 格式不對的參數直接清掉
}

$('a-go').addEventListener('click', doAuth);
$('a-switch').addEventListener('click', () => setAuthMode(authMode === 'login' ? 'signup' : 'login'));
$('a-pass').addEventListener('keydown', (e) => { if (e.key === 'Enter') doAuth(); });
$('a-guest').addEventListener('click', () => {
  history.replaceState(null, '', '/');
  pageParams.delete('next');
  enter();
});
$('h-login').addEventListener('click', showAuth);
$('h-logout').addEventListener('click', async () => { await api('/api/logout', { method: 'POST' }); enter(); });

// 搜尋
function doSearch() {
  state.query = $('search-input').value.trim();
  renderTagBar();
  loadFeed().catch((e) => { $('feed').innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
}
$('search-go').addEventListener('click', doSearch);
$('search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });

// PWA 安裝提示（Chrome/Android； iOS 用 Safari「加入主畫面」）
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('h-install').hidden = false;
});
$('h-install').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $('h-install').hidden = true;
});

$('mode-toggle').textContent = state.display === 'compact' ? t('簡潔') : t('完整');
enter();
