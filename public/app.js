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

const state = { me: null, zone: 'plaza', tab: 'recommend', cursor: null, postId: null, query: '', display: localStorage.getItem('displayMode') || 'full' };
const ZONE_VISIBILITY = { plaza: 'public', followers: 'followers', private: 'private' };
const VISIBILITY_LABEL = { public: '🌐 公開', followers: '👥 追蹤者', private: '🔒 私人' };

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

// mybook 不載入 KaTeX/mermaid；decorateRich 保留為相容入口
function decorateRich(root) { void root; }

// 純文字模式：保留換行；網址自動變連結（YouTube 之後再轉成嵌入影片），#標籤 一樣高亮
function renderPlain(text) {
  return esc(text)
    .split(/\n{2,}/)
    .map((b) => `<p>${mdInline(b.replace(/\n/g, '<br>'))}</p>`)
    .join('');
}

// 貼文文字渲染：markdown 或 純文字，兩種模式都保留換行；#標籤 高亮、YouTube 網址嵌影片
function renderText(text) {
  const html = renderMd(text);
  // 只在標籤外處理（視覺起頭是行首、空白或前一個標籤的結尾 >），連結等屬性內不會中招
  const tagged = html.replace(/(^|[\s(（>])#([^\s#<>]{1,24})/g, (m, pre, t) => `${pre}<span class="post-tag" data-tag="${esc(t.toLowerCase())}">#${t}</span>`);
  return embedifyYouTube(tagged);
}

// YouTube 網址轉 iframe：
//   排版後模式是 <a href=...>；純文字模式也會先自動連結再轉，兩種模式都能看影片
function embedifyYouTube(html) {
  return html.replace(/<a href="(https?:\/\/[^"]*?(?:youtube\.com|youtu\.be)[^"]*)"[^>]*>([\s\S]*?)<\/a>/g,
    (m, href, label) => {
      const id = (href.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/) || [])[1];
      if (!id) return m;
      return `<div class="yt-embed"><iframe src="https://www.youtube-nocookie.com/embed/${id}" loading="lazy" title="${esc((label.match(/https?:\/\/\S+/) || [href])[0])}" allowfullscreen allow="encrypted-media"></iframe></div>`;
    });
}

const avatarInitial = (name) => esc(((name || '?').match(/[a-z0-9]/i) || [])[0] || '?').toUpperCase();

function timeAgo(iso) {
  const s = (Date.now() - new Date(iso.replace(' ', 'T') + 'Z').getTime()) / 1000;
  if (s < 60) return '剛剛';
  if (s < 3600) return `${s / 60 | 0} 分鐘`;
  if (s < 86400) return `${s / 3600 | 0} 小時`;
  if (s < 86400 * 7) return `${s / 86400 | 0} 天`;
  return (iso || '').slice(0, 10);
}

// ---------- 貼文渲染 ----------


// 完整模式：影片網址直接內嵌播放（YouTube / Vimeo / mp4・webm）
function embedHTML(url) {
  if (!url) return '';
  let u;
  try { u = new URL(url); } catch { return ''; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  let src = '';
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const id = u.searchParams.get('v')
      || (u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{6,})/) || [])[1];
    if (id) src = `https://www.youtube-nocookie.com/embed/${id}`;
  } else if (host === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0];
    if (/^[\w-]{6,}$/.test(id)) src = `https://www.youtube-nocookie.com/embed/${id}`;
  } else if (host === 'vimeo.com') {
    const id = (u.pathname.match(/^\/(\d+)/) || [])[1];
    if (id) src = `https://player.vimeo.com/video/${id}`;
  }
  if (src) {
    return `<div class="embed"><iframe src="${esc(src)}" loading="lazy" allowfullscreen
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
      referrerpolicy="strict-origin-when-cross-origin" title="內嵌影片"></iframe></div>`;
  }
  if (/\.(mp4|webm)(\?|$)/i.test(u.pathname)) {
    return `<video class="post-video" src="${esc(url)}" controls preload="metadata"></video>`;
  }
  return '';
}

function postHTML(p, forceFull) {
  if (state.display === 'compact' && forceFull !== true) {
    const label = p.title || p.url || (p.text || p.quote || '').split('\n')[0] || '（無標題）';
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
  const linkCard = p.url ? `
    <a class="link-card" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">
      <span class="link-title">${esc(p.title || p.url)}</span>
      <span class="link-url">${esc(p.url)}</span>
    </a>` : '';
  const quote = p.quote ? `<blockquote class="clip-quote">${esc(p.quote)}</blockquote>` : '';
  return `
  <article class="post" data-id="${p.id}">
    <div class="post-head">
      ${avatar}
      <span class="post-user" data-open-user="${esc(p.author.name)}">${esc(p.author.display_name || p.author.name)}</span>
      <span class="kind-badge ${p.visibility}">${VISIBILITY_LABEL[p.visibility] || VISIBILITY_LABEL.public}</span>
      <span class="post-time">${timeAgo(p.createdAt)}</span>
    </div>
    ${linkCard}
    ${embedHTML(p.url)}
    ${quote}
    ${p.text ? `<div class="post-text" data-open-post="${p.id}">${renderText(p.text)}</div>` : ''}
    ${p.image ? `<img class="post-image" src="${esc(p.image)}" loading="lazy" alt="截圖/貼圖" data-open-post="${p.id}">` : ''}
    <div class="post-actions">
      ${likeBtn}
      <button class="act" data-open-post="${p.id}">💬 ${p.comments}</button>
      ${p.url ? `<button class="act" data-copy-url="${esc(p.url)}">複製網址</button>` : ''}
      ${p.mine ? ['public', 'followers', 'private'].filter((v) => v !== p.visibility)
        .map((v) => `<button class="act" data-move-post="${p.id}" data-move-to="${v}">移到${VISIBILITY_LABEL[v]}</button>`).join('') : ''}
      ${p.mine ? `<button class="act del" data-post-act="del" data-id="${p.id}">刪除</button>` : ''}
    </div>
  </article>`;
}

function renderFeed(res) {
  const feed = $('feed');
  if (!state.cursor) feed.innerHTML = '';
  if (!res.posts.length && !state.cursor) {
    feed.innerHTML = `<div class="empty">${{ following: '還沒追蹤任何人，去公開廣場點別人的名字追蹤吧！', followers: '追蹤者區還沒有貼文。你追蹤的人發「追蹤者可見」的貼文會出現在這裡；你也可以在這區發文給追蹤你的人看。', private: '私人區是空的。用 Chrome extension 或上方 ＋ 把書籤、區塊、截圖收進來，只有你看得到。', hot: '今天還沒有人被按讚。' }[state.tab] || '還沒有任何筆記，發第一篇吧！'}</div>`;
  }
  feed.insertAdjacentHTML('beforeend', res.posts.map(postHTML).join(''));
  decorateRich($('feed'));
  state.cursor = res.nextCursor;
  $('feed-more').hidden = !res.nextCursor;
}

async function loadFeed(reset = true) {
  if (reset) state.cursor = null;
  const res = await api(`/api/feed?tab=${state.tab}${state.cursor ? `&cursor=${state.cursor}` : ''}${state.query ? `&q=${encodeURIComponent(state.query)}` : ''}`);
  renderFeed(res);
}

function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab[data-tab]').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === tab));
  $('feed').innerHTML = '<div class="empty">載入中…</div>';
  loadFeed().catch((e) => { $('feed').innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
}

async function loadTagBar() {
  const bar = $('tag-bar');
  try {
    const { tags } = await api(`/api/tags?zone=${state.zone}`);
    if (!tags.length) { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    bar.innerHTML = tags.map(({ tag, n }) =>
      `<button class="tag-chip ${state.query === '#' + tag ? 'active' : ''}" data-tag="${esc(tag)}">#${esc(tag)} <span>${n}</span></button>`).join('');
  } catch { bar.hidden = true; }
}
function filterByTag(tag) {
  const q = `#${tag}`;
  state.query = state.query === q ? '' : q;
  $('search-input').value = state.query;
  loadTagBar();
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

const POST_MAX = 10000;

function composeCount() {
  const n = $('compose-text').value.length;
  const over = n > POST_MAX;
  $('compose-count').textContent = over
    ? `超過字數限制：${n} / ${POST_MAX}，請刪減後再發佈`
    : `${n} / ${POST_MAX}`;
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
const closeCompose = () => { $('compose-modal').hidden = true; };
async function loadComposeTags() {
  const box = $('compose-tags');
  try {
    const { tags } = await api('/api/tags?zone=private');
    if (!tags.length) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '<span class="muted">常用標籤：</span>' + tags.slice(0, 12).map(({ tag }) =>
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
  if (!IMAGE_TYPES_OK.includes(file.type)) { $('compose-msg').textContent = '只支援 jpeg / png / webp / gif'; return; }
  if (file.size > 5 * 1024 * 1024) { $('compose-msg').textContent = '圖片最大 5MB'; return; }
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
  if (text.length > POST_MAX) return;
  if (!text.trim() && !url && !quote && !state.composeImage) {
    $('compose-msg').textContent = '寫點內容，或附上網址/區塊/截圖';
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

async function openPost(id) {
  state.postId = id;
  $('post-modal').hidden = false;
  $('comment-input').focus();
  await refreshPost();
}

async function refreshPost() {
  try {
    const { post, comments, views } = await api(`/api/posts/${state.postId}`);
    $('post-detail').innerHTML = `
      ${postHTML(post, true)}
      <div class="post-time">${views} 次瀏覽</div>
      ${comments.map((c) => `
        <div class="comment">
          <div class="comment-head">
            <span class="comment-user" data-open-user="${esc(c.name)}">${esc(c.name)}</span>
            <span class="post-time">${timeAgo(c.created_at)}</span>
            ${c.mine ? `<button class="del" data-comment-del="${c.id}">刪除</button>` : ''}
          </div>
          <div class="post-text" style="font-size:14px">${renderText(c.text)}</div>
        </div>`).join('')}`;
    decorateRich($('post-detail'));
  } catch (e) {
    $('post-detail').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

const closePost = () => { $('post-modal').hidden = true; state.postId = null; };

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
  $('profile-body').innerHTML = '<div class="empty">載入中…</div>';
  try {
    const { user, followers, following, meFollows, isMe, posts } = await api(`/api/u/${encodeURIComponent(name)}`);
    $('profile-body').innerHTML = `
      <div class="profile-head">
        ${user.avatar_url ? `<img class="avatar avatar-img big" src="${esc(user.avatar_url)}" alt="">` : `<div class="avatar">${avatarInitial(user.name)}</div>`}
        <div class="profile-name">${esc(user.display_name || user.name)} <span class="post-time">@${esc(user.name)}</span></div>
        <div class="profile-bio">${esc(user.bio || '這個人什麼都沒寫。')}</div>
        <div class="profile-stats">
          <span>追蹤者 ${followers}</span><span>追蹤中 ${following}</span><span>筆記 ${posts.length}</span>
        </div>
        ${!isMe ? `<button class="primary" id="follow-btn" data-follow="${user.id}" data-following="${meFollows ? 1 : 0}">${meFollows ? '已追蹤（可看追蹤者區）・取消追蹤' : '追蹤（可看追蹤者區）'}</button>` : ''}
      </div>
      ${posts.map(postHTML).join('') || '<div class="empty">還沒有任何筆記。</div>'}`;
    decorateRich($('profile-body'));
    state.profileData = { user, isMe };
  } catch (e) {
    $('profile-body').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ---------- 事件 ----------

document.body.addEventListener('click', async (ev) => {
  const t = ev.target;

  const openUser = t.closest('[data-open-user]');
  if (openUser) { ev.stopPropagation(); closePost(); return openProfile(openUser.dataset.openUser); }

  const tagEl = t.closest('[data-tag]');
  if (tagEl) { ev.stopPropagation(); closePost(); return filterByTag(tagEl.dataset.tag); }

  const openPostEl = t.closest('[data-open-post]');
  if (openPostEl) { ev.stopPropagation(); return openPost(Number(openPostEl.dataset.openPost)); }

  const copyBtn = t.closest('[data-copy-url]');
  if (copyBtn) {
    ev.stopPropagation();
    try { await navigator.clipboard.writeText(copyBtn.dataset.copyUrl); copyBtn.textContent = '已複製'; }
    catch { prompt('複製這個網址', copyBtn.dataset.copyUrl); }
    return;
  }

  const moveBtn = t.closest('[data-move-post]');
  if (moveBtn) {
    ev.stopPropagation();
    try {
      await api(`/api/posts/${moveBtn.dataset.movePost}/visibility`, {
        method: 'PATCH', body: JSON.stringify({ visibility: moveBtn.dataset.moveTo }),
      });
      if (state.postId) refreshPost();
      if (state.profileName) openProfile(state.profileName);
      loadFeed();
    } catch (e) { alert(e.message); }
    return;
  }

  const act = t.closest('[data-post-act]');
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
      if (!confirm('刪掉這篇筆記？')) return;
      act.textContent = '刪除中…';
      try {
        await api(`/api/posts/${id}`, { method: 'DELETE' });
        closePost(); // 詳情視窗開著就自動關閉
        if (state.profileName) openProfile(state.profileName);
        loadFeed();
      } catch (e) { alert(e.message); }
    }
    return;
  }

  const cd = t.closest('[data-comment-del]');
  if (cd) { await api(`/api/comments/${cd.dataset.commentDel}`, { method: 'DELETE' }); return refreshPost(); }

  const fb = t.closest('[data-follow]');
  if (fb) {
    const { following } = await api(`/api/follow/${fb.dataset.follow}`, { method: 'POST' });
    fb.textContent = following ? '已追蹤（可看追蹤者區）・取消追蹤' : '追蹤（可看追蹤者區）';
    return;
  }
});

document.querySelectorAll('.tab[data-tab]').forEach((b) =>
  b.addEventListener('click', () => switchTab(b.dataset.tab)));
$('zone-select').addEventListener('change', (e) => switchZone(e.target.value));
$('feed-more').addEventListener('click', () => loadFeed(false));

// ---------- 顯示模式（簡潔 / 完整）單鈕切換 ----------

function setDisplay(display) {
  state.display = display;
  localStorage.setItem('displayMode', display);
  $('mode-toggle').textContent = display === 'compact' ? '簡潔' : '完整';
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
$('post-close').addEventListener('click', closePost);
const closeProfile = () => { $('profile-modal').hidden = true; state.profileName = null; };
$('profile-close').addEventListener('click', closeProfile);
[$('compose-modal'), $('post-modal'), $('profile-modal')].forEach((m) =>
  m.addEventListener('click', (e) => { if (e.target === m) { m.hidden = true; if (m === $('profile-modal')) state.profileName = null; } }));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeCompose(); closePost(); closeProfile(); }
});

// ---------- 帳號 ----------

let authMode = 'login';
function setAuthMode(m) {
  authMode = m;
  $('a-name-row').hidden = m !== 'signup';
  $('a-go').textContent = m === 'login' ? '登入' : '註冊';
  $('a-switch-text').textContent = m === 'login' ? '還沒有帳號？' : '已經有帳號了？';
  $('a-switch').textContent = m === 'login' ? '註冊' : '登入';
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
      $('a-google').textContent = '用 Google 登入';
      $('a-google').onclick = () => { location.href = `/auth/google${suffix}`; };
    }
    if (providers.github) {
      $('a-github').disabled = false;
      $('a-github').textContent = '用 GitHub 登入';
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
  switchZone('plaza');
  if (prefill && state.me) openCompose(prefill);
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
  loadTagBar();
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

$('mode-toggle').textContent = state.display === 'compact' ? '簡潔' : '完整';
enter();
