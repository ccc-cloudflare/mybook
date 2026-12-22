// 標題純函式（與後端 cleanTabTitle 邏輯一致，可單元測試）
// 標題只抓分頁 title（document.title 清理後）；站名視為沒有，留空白給使用者填。
// 下方 pickCaption/pickAuthor/parseEmbedded 等舊函式保留備用，sidepanel 不再呼叫。
const SITE_TITLES = new Set(['facebook', 'instagram', 'threads', 'x', 'youtube', 'twitter', 'vimeo']);
export const cleanTabTitle = (title) => String(title || '').trim()
  .replace(/^\(\d+\)\s*/, '')
  .replace(/\s*[-|·]\s*(YouTube|Facebook|Instagram|Threads|X|Twitter|Vimeo)$/i, '')
  .trim();
export const isSiteTitle = (title) => SITE_TITLES.has(cleanTabTitle(title).toLowerCase());

// 分頁 title 清理後若是站名（Facebook/Instagram…）視為沒有標題，回空字串
export function tabTitle(raw) {
  const v = cleanTabTitle(raw);
  return v && !isSiteTitle(v) ? v.slice(0, 200) : '';
}
// 送出時標題空白就用網址當標題；網址也空就維持空（後端 fallback）
// pendingDraft/pendingPick 只在短時間內有效：右鍵/快捷鍵/標記後立刻開面板才套用，
// 過期或舊版沒時間戳的暫存直接丟棄，避免隔很久開面板被舊網址/標題覆寫手填內容
export function freshPending(item, now = Date.now(), maxAgeMs = 2 * 60 * 1000) {
  return Boolean(item && Number.isFinite(item.ts) && now - item.ts >= 0 && now - item.ts <= maxAgeMs);
}
export function resolveTitle(title, url) {
  return String(title || '').trim() || String(url || '').trim();
}

const firstLine = (raw, max) => String(raw || '').split(/\r?\n/)
  .map((l) => l.trim()).find(Boolean)?.replace(/\s+/g, ' ').slice(0, max).trim() || '';

// UI/導覽文字（按鈕、選單、計數），不能當 caption
const UI_WORDS = new Set([
  'like', 'comment', 'comments', 'share', 'follow', 'following', 'followers',
  'send', 'save', 'reply', 'replies', 'repost', 'views', 'view', 'see more',
  'see translation', 'original audio', 'suggested for you', 'sponsored',
  '讚', '留言', '分享', '追蹤', '追蹤中', '傳送', '儲存', '回覆', '轉發',
  '查看更多', '顯示更多', '查看翻譯', '原始音訊', '為你推薦', '贊助', '檢視次數',
  '点赞', '评论', '关注', '发送', '保存', '回复', '转发', '查看更多', '原创音频',
  // Facebook 導覽/登入（reel 全螢幕 overlay 周邊常見）
  'log in', 'sign up', 'forgot password', 'forgot account', 'watch', 'marketplace',
  'groups', 'gaming', 'menu', 'home', 'friends', 'notifications', 'messages',
  'reels', 'video', 'videos', 'see all', 'create account', 'not now', 'close',
  '登入', '註冊', '忘記密碼', '忘記帳號', '市集', '社團', '遊戲', '選單', '首頁',
  '朋友', '好友', '通知', '訊息', '動態消息', '影片', '建立帳號', '稍後再說', '關閉',
  '登录', '注册', '忘记密码', '集市', '小组', '游戏', '菜单', '首页', '通知', '消息',
]);
export function isUiText(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[!！。.…]+$/, '');
  if (!s) return true;
  if (UI_WORDS.has(s)) return true;
  if (/^[\d,.]+[kmb萬万]?\s*(likes?|comments?|shares?|views?|讚|留言|分享|次觀看|次观看)?$/i.test(s)) return true;
  if (/^\d+\s*(小時|分鐘|天|週|秒|hours?|minutes?|days?|weeks?|seconds?)(前| ago)?$/i.test(s)) return true;
  if (/^(https?:\/\/|www\.)/i.test(s)) return true;
  return false;
}

// 從 DOM 文字候選挑 caption：非 UI 字、去重；
// 優先含 hashtag/中文或較長者，同分取先出現的。
// FB reel caption 可能只有短句＋hashtag，且 overlay 候選雜訊多：
// FB 域名降低長度門檻（有 hashtag 4 字、一般 6 字），其他站維持 10 字。
// 候選可為純字串（舊呼叫相容）或 { text, score?, near?, excluded? }：
// score 是接近度加分（注入函式依與 video 的 DOM 距離/overlay 容器計算，
// 可為負＝降權），near=true 視為強接近（+320，足以壓過 feed 裡的長貼文——
// 長度分上限 120＋hashtag 40＋中文 30＋標點 10＝200）。
// excluded=true（composer/導覽列等）直接跳過。
export function pickCaption(candidates = [], urlOrOpts = '') {
  const url = typeof urlOrOpts === 'string' ? urlOrOpts : (urlOrOpts?.url || '');
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\.|^m\./, ''); } catch { /* ignore */ }
  const isFb = host === 'facebook.com' || host === 'fb.watch';
  const byText = new Map();
  (candidates || []).forEach((raw, i) => {
    const obj = raw && typeof raw === 'object' ? raw : null;
    if (obj?.excluded) return;
    const s = String(obj ? (obj.text ?? '') : (raw || '')).replace(/\s+/g, ' ').trim();
    const hasTag = /#[^\s#]{1,30}/.test(s);
    const minLen = isFb ? (hasTag ? 4 : 6) : 10;
    if (s.length < minLen || s.length > 500 || isUiText(s)) return;
    if (isSiteTitle(s)) return;
    let bonus = 0;
    if (obj) {
      if (Number.isFinite(obj.score)) bonus += obj.score;
      if (Number.isFinite(obj.bonus)) bonus += obj.bonus;
      if (Number.isFinite(obj.proximity)) bonus += obj.proximity;
      if (obj.near === true) bonus += 320;
      else if (Number.isFinite(obj.near)) bonus += obj.near <= 1 ? obj.near * 320 : obj.near;
    }
    let score = Math.min(s.length, 120) + bonus;
    if (hasTag) score += 40; // hashtag 是 caption 強訊號
    if (/[\u4e00-\u9fff]/.test(s)) score += 30; // 中文 caption 優先於英文 UI 殘留
    if (/[，。！？,.!?]/.test(s)) score += 10;
    const prev = byText.get(s);
    // 同文字重複出現（overlay＋feed 各一份）保留最高分那份
    if (!prev || score > prev.score) byText.set(s, { s, score, i: prev ? Math.min(prev.i, i) : i });
  });
  const scored = [...byText.values()];
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored[0]?.s || '';
}

// FB 把貼文資料嵌在 script JSON 裡（Relay/Comet），caption 常在
// "message":{"text":"..."} 或 "caption":"..."，作者在 "name":"..."。
// 輸入是注入函式切出的 script 片段（或整段 script 文字），逐欄位 regex 抽取並 JSON 解碼。
const EMBEDDED_PATTERNS = [
  ['messages', /"message"\s*:\s*\{\s*"text"\s*:\s*"((?:\\.|[^"\\])*)"/g],
  ['captions', /"caption"\s*:\s*"((?:\\.|[^"\\])*)"/g],
  ['titles', /"title"\s*:\s*"((?:\\.|[^"\\])*)"/g],
  ['names', /"name"\s*:\s*"((?:\\.|[^"\\])*)"/g],
];
// 從 URL 取目前影片 id（reel/{id}、{page}/videos/{id}、watch?v={id}）
export function videoIdFromUrl(url = '') {
  let u;
  try { u = new URL(url); } catch { return ''; }
  const seg = u.pathname.split('/').filter(Boolean);
  if ((seg[0] === 'reel' || seg[0] === 'reels') && /^\d+$/.test(seg[1] || '')) return seg[1];
  const vi = seg.indexOf('videos');
  if (vi >= 0 && /^\d+$/.test(seg[vi + 1] || '')) return seg[vi + 1];
  const v = u.searchParams.get('v') || '';
  return /^\d+$/.test(v) ? v : '';
}
// script 片段同時含目前 reel id → 該 message/caption 幾乎確定是這支影片的，
// 大幅加分；不含 id 的可能是 feed 裡其他貼文（例如使用者剛發的文），降權，
// 讓 DOM overlay caption 有機會贏。回傳的 messages/captions 仍是字串陣列
// （依分數排序，相容舊呼叫），weighted 則是給 pickCaption 的加權候選。
export function parseEmbedded(scriptTexts = [], urlOrOpts = '') {
  const url = typeof urlOrOpts === 'string' ? urlOrOpts : (urlOrOpts?.url || '');
  const videoId = (typeof urlOrOpts === 'object' && urlOrOpts?.id) || videoIdFromUrl(url);
  const out = { messages: [], captions: [], titles: [], names: [] };
  const weighted = { messages: [], captions: [] };
  const best = { messages: new Map(), captions: new Map() };
  for (const raw of scriptTexts || []) {
    const text = String(raw || '');
    if (!text) continue;
    const hasId = !!videoId && text.includes(videoId);
    for (const [key, re] of EMBEDDED_PATTERNS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        let v = '';
        try { v = JSON.parse(`"${m[1]}"`); } catch { continue; }
        v = String(v).replace(/\s+/g, ' ').trim();
        if (v.length < 2 || v.length > 500) continue;
        if (isUiText(v) || isSiteTitle(v)) continue;
        if (key === 'messages' || key === 'captions') {
          const score = !videoId ? 0 : hasId ? 320 : -120;
          const prev = best[key].get(v);
          if (!prev || score > prev.score) best[key].set(v, { text: v, score });
        } else if (!out[key].includes(v)) out[key].push(v);
      }
    }
  }
  for (const key of ['messages', 'captions']) {
    weighted[key] = [...best[key].values()].sort((a, b) => b.score - a.score);
    out[key] = weighted[key].map((c) => c.text);
  }
  out.weighted = weighted;
  return out;
}

// strong/span 作者名候選：短、非 UI 字、非站名
export function pickAuthorText(texts = []) {
  for (const raw of texts || []) {
    const name = String(raw || '').replace(/\s+/g, ' ').trim();
    if (name.length >= 2 && name.length <= 60 && !isUiText(name) && !isSiteTitle(name)) return name;
  }
  return '';
}

// 從 profile 連結挑作者名：依站別路徑格式，排除功能頁
const NON_PROFILE = new Set(['reel', 'reels', 'watch', 'videos', 'p', 'explore', 'accounts',
  'direct', 'stories', 'share', 'groups', 'events', 'marketplace', 'gaming', 'login',
  'home', 'notifications', 'messages', 'search', 'settings', 'profile.php', 'hashtag',
  'status', 'i', 'intent', 'compose', 'following', 'followers']);
export function pickAuthor(links = [], url = '') {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\.|^m\./, ''); } catch { /* ignore */ }
  for (const { text, href } of links || []) {
    const name = String(text || '').replace(/\s+/g, ' ').trim();
    if (!name || name.length > 60 || isUiText(name) || isSiteTitle(name)) continue;
    let seg = [];
    try { seg = new URL(href, url || 'https://example.com').pathname.split('/').filter(Boolean); }
    catch { continue; }
    if (!seg.length) continue;
    // FB 作者連結：/{username}、/profile.php?id=…、/people/{name}/{id}
    if (host === 'facebook.com') {
      if (seg.length === 1 && !NON_PROFILE.has(seg[0].toLowerCase())) return name;
      if (seg[0] === 'profile.php') return name;
      if (seg[0] === 'people' && seg.length >= 2) return name;
      continue;
    }
    if (NON_PROFILE.has(seg[0].toLowerCase())) continue;
    if (host === 'instagram.com' && seg.length === 1) return name;
    if ((host === 'threads.net' || host === 'threads.com') && seg[0].startsWith('@')) return name;
    if ((host === 'x.com' || host === 'twitter.com') && seg.length === 1) return name;
  }
  return '';
}

function typeLabel(url) {
  let u;
  try { u = new URL(url); } catch { return ''; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  const seg = u.pathname.split('/').filter(Boolean);
  if (host === 'facebook.com' || host === 'fb.watch') {
    return (seg[0] === 'reel' || (seg[0] === 'share' && seg[1] === 'r')) ? 'Facebook Reel' : 'Facebook 影片';
  }
  if (host === 'instagram.com') return (seg[0] === 'reel' || seg[0] === 'reels') ? 'Instagram Reel' : 'Instagram 貼文';
  if (host === 'threads.net' || host === 'threads.com') return 'Threads 貼文';
  if (host === 'x.com' || host === 'twitter.com') return 'X 貼文';
  if (host === 'youtube.com' || host === 'youtu.be') return 'YouTube 影片';
  return '';
}

// 只抓分頁 title：不看 og/meta/JSON-LD/DOM caption/作者名，沒有就回空字串
export function pickTitle(info = {}) {
  return tabTitle(typeof info === 'string' ? info : info?.title);
}

// caption 全文供 quote 欄位：og:description 優先，否則 DOM caption
export function pickQuote(info = {}, title = '') {
  const embedded = info.embedded || parseEmbedded(info.scriptTexts, info.url);
  const caption = String(info.caption || pickCaption([
    ...(embedded.weighted?.messages || embedded.messages || []),
    ...(embedded.weighted?.captions || embedded.captions || [])
      .map((c) => (c && typeof c === 'object' ? { ...c, score: (c.score || 0) - 20 } : c)),
    ...(info.candidates || []), ...(info.ariaLabels || []),
  ], info.url) || '').trim();
  for (const raw of [info.ogDescription, info.twitterDescription, caption, info.jsonLdDescription]) {
    const v = String(raw || '').trim().slice(0, 500);
    if (v && v !== title && !isSiteTitle(v)) return v;
  }
  return '';
}
