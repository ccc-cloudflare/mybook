// mybook Worker：同一份程式碼跑 Cloudflare Workers 與 rucloud。
// 只用兩邊都支援的綁定與 API：D1、KV、Workers Assets、Web Crypto、fetch。
//
//   /api/*    帳號、貼文/書籤/區塊/截圖、留言、讚、追蹤（D1）
//   /auth/*   Google / GitHub OAuth 登入（設定 client id/secret 後啟用）
//   /oauth/*  mybook 自己當 OAuth 授權伺服器（Chrome extension 用，PKCE）
//   /img/*    KV 裡的截圖/貼圖（私人貼文的圖只有本人能看）
//   其他      public/ 靜態資產（同時是 PWA 前端）

const COOKIE = 'session';
const SESSION_DAYS = 30;
const PAGE_SIZE = 20;
const ACCESS_TOKEN_MS = 24 * 3600_000;
const REFRESH_TOKEN_MS = 90 * 86400_000;
const OAUTH_CLIENT_ID = 'mybook-extension';
const OAUTH_SCOPES = ['profile:read', 'posts:write'];
const enc = new TextEncoder();

const json = (obj, status = 200, headers = {}) => new Response(JSON.stringify(obj), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
});
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => new Uint8Array((h.match(/../g) || []).map((b) => parseInt(b, 16)));
const randomHex = (bytes) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function sha256Hex(data) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(data)));
}
async function hmacHex(data, secret) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: unhex(saltHex), iterations: 100_000, hash: 'SHA-256' }, key, 256));
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
async function readJson(request) {
  try { return await request.json(); } catch { throw new HttpError(400, '格式不對'); }
}
async function handle(fn) {
  try { return await fn(); } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    return json({ error: `伺服器錯誤：${e.message}` }, 500);
  }
}
function publicOrigin(request, env) {
  return (env.PUBLIC_ORIGIN || new URL(request.url).origin).replace(/\/$/, '');
}
function safeNext(next) {
  const n = String(next || '');
  return (n.startsWith('/') && !n.startsWith('//')) ? n : '/';
}

// ---------- CORS（Chrome extension 以 Bearer token 呼叫 API）----------

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  if (!/^(chrome-extension|moz-extension|safari-web-extension):\/\//.test(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}
function withCors(request, response) {
  const headers = corsHeaders(request);
  if (!Object.keys(headers).length) return response;
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
  return out;
}

// ---------- session cookie 與 Bearer token ----------

function getCookie(request, name) {
  const m = (request.headers.get('Cookie') || '')
    .match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
  return m && decodeURIComponent(m[1]);
}
async function sessionCookie(userId, env) {
  const exp = Date.now() + SESSION_DAYS * 86400_000;
  const payload = `${userId}.${exp}`;
  const token = `${payload}.${await hmacHex(payload, env.AUTH_SECRET)}`;
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
async function cookieUserId(request, env) {
  if (!env.AUTH_SECRET) return null;
  const token = getCookie(request, COOKIE);
  if (!token) return null;
  const [id, exp, sig] = token.split('.');
  if (!id || !exp || !sig || Number(exp) < Date.now()) return null;
  const expected = await hmacHex(`${id}.${exp}`, env.AUTH_SECRET);
  return timingSafeEqual(expected, sig) ? Number(id) : null;
}
async function bearerAuth(request, env, db) {
  const m = (request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const row = await db.prepare(
    `SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = 'access' AND revoked = 0`)
    .bind(await sha256Hex(m[1].trim())).first();
  if (!row || (row.expires_at && row.expires_at < Date.now())) return null;
  await db.prepare(`UPDATE oauth_tokens SET last_used_at = datetime('now') WHERE id = ?`)
    .bind(row.id).run().catch(() => {});
  return { userId: row.user_id, scopes: row.scopes.split(/\s+/).filter(Boolean), via: 'bearer' };
}
// 回傳 { userId, scopes, via } 或 null。cookie 登入擁有全部 scope。
async function authContext(request, env, db) {
  const bearer = await bearerAuth(request, env, db);
  if (bearer) return bearer;
  const userId = await cookieUserId(request, env);
  return userId ? { userId, scopes: [...OAUTH_SCOPES], via: 'cookie' } : null;
}
function requireScope(auth, scope) {
  if (!auth) throw new HttpError(401, '請先登入');
  if (!auth.scopes.includes(scope)) throw new HttpError(403, `token 缺少 ${scope} 權限`);
}
// cookie 驗證的寫入要求同源（防 CSRF）；Bearer token 不受 cookie CSRF 影響
function checkCsrf(request, auth) {
  if (!auth || auth.via !== 'cookie') return;
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
  const origin = request.headers.get('Origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) {
    throw new HttpError(403, '跨站請求被拒絕');
  }
}

// ---------- 顯示層 ----------

async function likeCount(db, kv, postId) {
  const cached = await kv.get(`like:${postId}`);
  if (cached !== null) return Number(cached);
  const row = await db.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id = ?').bind(postId).first();
  await kv.put(`like:${postId}`, String(row.n), { expirationTtl: 86400 * 7 });
  return row.n;
}
async function bumpLike(kv, postId, delta) {
  const key = `like:${postId}`;
  const n = Math.max(0, Number(await kv.get(key) || 0) + delta);
  await kv.put(key, String(n), { expirationTtl: 86400 * 7 });
  return n;
}
async function bumpHot(kv, postId) {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const key = `hot:${day}`;
  const rank = new Map(Object.entries(await kv.get(key, 'json') || {})
    .map(([k, v]) => [Number(k), Number(v)]));
  rank.set(postId, (rank.get(postId) || 0) + 1);
  await kv.put(key, JSON.stringify(Object.fromEntries([...rank.entries()]
    .sort((a, b) => b[1] - a[1]).slice(0, 20))), { expirationTtl: 86400 * 2 });
}
async function decoratePost(db, kv, post, meId) {
  const [likes, commentCount, liked, author, tagRows] = await Promise.all([
    likeCount(db, kv, post.id),
    db.prepare('SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND deleted = 0').bind(post.id).first(),
    meId ? db.prepare('SELECT 1 AS x FROM likes WHERE post_id = ? AND user_id = ?').bind(post.id, meId).first()
      : Promise.resolve(null),
    db.prepare('SELECT id, name, display_name, avatar_url, bio FROM users WHERE id = ?').bind(post.user_id).first(),
    db.prepare('SELECT tag FROM post_tags WHERE post_id = ? ORDER BY tag').bind(post.id).all()
      .then((r) => r.results).catch(() => []),
  ]);
  return {
    id: post.id, kind: post.kind, title: post.title, url: post.url,
    quote: post.quote, selector: post.selector, text: post.text,
    image: post.image || '', visibility: post.visibility,
    createdAt: post.created_at, author,
    likes, comments: commentCount.n, likedByMe: !!liked, mine: meId === post.user_id,
    tags: tagRows.map((r) => r.tag),
  };
}
const tagsOf = (text) => [...new Set(
  [...String(text || '').matchAll(/#([^\s#<>]{1,24})/g)].map((m) => m[1].toLowerCase()))];
async function saveTags(db, postId, text) {
  for (const tag of tagsOf(text)) {
    await db.prepare('INSERT OR IGNORE INTO post_tags (post_id, tag) VALUES (?, ?)')
      .bind(postId, tag).run();
  }
}
// 舊貼文一次性回填標籤（KV 旗標控制，只跑一次）
async function backfillTags(db, kv) {
  if (await kv.get('tags_backfilled_v1')) return;
  const posts = (await db.prepare(
    "SELECT id, text FROM posts WHERE deleted = 0 AND text LIKE '%#%'").all()).results;
  for (const post of posts) await saveTags(db, post.id, post.text);
  await kv.put('tags_backfilled_v1', '1');
}

// ---------- 標題 fallback（存入時算）----------
// FB/IG/Threads/X 分頁標題常是站名或空，存入時用固定規則補像樣標題。
const SITE_TITLES = new Set(['facebook', 'instagram', 'threads', 'x', 'youtube', 'twitter', 'vimeo']);
// 分頁標題常帶通知數前綴 (8) 與站名後綴 - YouTube，清掉再判斷/使用
const cleanTabTitle = (title) => String(title || '').trim()
  .replace(/^\(\d+\)\s*/, '')
  .replace(/\s*[-|·]\s*(YouTube|Facebook|Instagram|Threads|X|Twitter|Vimeo)$/i, '')
  .trim();
const isSiteTitle = (title) => SITE_TITLES.has(cleanTabTitle(title).toLowerCase());

function cleanLine(raw, stripTags) {
  let line = String(raw || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  if (stripTags) line = line.replace(/#[^\s#<>]{1,24}/g, ' ');
  line = line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // 圖片語法留 alt
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // 連結語法留文字
    .replace(/^[#>*\-\s]+/, '') // 行首 markdown 標記
    .replace(/[#>*`]/g, '');
  return line.replace(/\s+/g, ' ').trim().slice(0, 60).trim();
}

function titleFromUrl(url) {
  let u;
  try { u = new URL(url); } catch { return ''; }
  const host = u.hostname.replace(/^www\.|^m\./, '').toLowerCase();
  const seg = u.pathname.split('/').filter(Boolean);
  const dec = (v) => { try { return decodeURIComponent(v); } catch { return v; } };
  if ((host === 'x.com' || host === 'twitter.com') && seg[1] === 'status' && seg[0]) {
    return `@${dec(seg[0])} 的 X 貼文`;
  }
  if ((host === 'threads.net' || host === 'threads.com') && seg[0]?.startsWith('@') && seg[1] === 'post') {
    return `${dec(seg[0])} 的 Threads 貼文`;
  }
  if (host === 'instagram.com') {
    if (seg[0] === 'reel' || seg[0] === 'reels') return 'Instagram Reel';
    if (seg[0] === 'p') return 'Instagram 貼文';
  }
  if (host === 'facebook.com') {
    if (seg[0] === 'reel' || (seg[0] === 'share' && seg[1] === 'r')) return 'Facebook Reel';
    if (seg.includes('videos') && seg[0] && seg[0] !== 'watch') return `${dec(seg[0])} 的 Facebook 影片`;
    if (seg[0] === 'watch' || seg[0] === 'share') return 'Facebook 影片';
  }
  if (host === 'fb.watch') return 'Facebook 影片';
  if (host === 'youtube.com' && (seg[0] === 'watch' || seg[0] === 'shorts' || seg[0] === 'live' || seg[0] === 'embed')) {
    return 'YouTube 影片';
  }
  if (host === 'youtu.be' && seg[0]) return 'YouTube 影片';
  const slug = dec(seg[seg.length - 1] || '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (slug.length >= 3 && !/^\d+$/.test(slug)) return `${host} ${slug}`.slice(0, 60).trim();
  return host;
}

function deriveTitle({ title, url, quote, text }, { force = false } = {}) {
  // 使用者手填標題原樣保留（只去頭尾空白），就算剛好是站名或帶站名後綴也不改；
  // 只有標題空白才 fallback。force 給舊貼文回填用：站名/通知數標題仍要換掉。
  const raw = String(title || '').trim();
  if (raw && !force) return raw;
  const t = cleanTabTitle(title);
  if (t && !isSiteTitle(t)) return t;
  return cleanLine(quote, false) || cleanLine(text, true)
    || (url ? titleFromUrl(url) : '') || t;
}


// oEmbed 取真標題（X/Threads/YouTube，免驗證端點；失敗/逾時回空走 fallback）
const decodeEntities = (v) => String(v || '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ');
function oembedEndpoint(url) {
  let u; try { u = new URL(url); } catch { return ''; }
  const host = u.hostname.replace(/^www\.|^m\./, '').toLowerCase();
  const enc = encodeURIComponent(url);
  if ((host === 'x.com' || host === 'twitter.com') && /\/status\/\d+/.test(u.pathname)) {
    return `https://publish.twitter.com/oembed?url=${enc}`;
  }
  if ((host === 'threads.net' || host === 'threads.com') && u.pathname.includes('/post/')) {
    return `https://graph.threads.net/v1.0/oembed?url=${enc}`;
  }
  if ((host === 'youtube.com' && (u.pathname === '/watch' || u.pathname.startsWith('/shorts/')))
      || host === 'youtu.be') {
    return `https://www.youtube.com/oembed?url=${enc}&format=json`;
  }
  return '';
}
async function oembedTitle(url) {
  const endpoint = oembedEndpoint(url);
  if (!endpoint) return '';
  try {
    const res = await Promise.race([
      fetch(endpoint, { headers: { Accept: 'application/json' } }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('oembed timeout')), 3000)),
    ]);
    if (!res.ok) return '';
    const data = await res.json();
    let title = cleanTabTitle(data.title || '');
    if (!title && data.html) {
      // X/Threads oEmbed 無 title 欄位，取 html 內文第一段
      const m = String(data.html).match(/<p[^>]*>([\s\S]*?)<\/p>/i);
      title = decodeEntities((m ? m[1] : '').replace(/<[^>]+>/g, ' '))
        .replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
      if (title && data.author_name) title = `${data.author_name}：${title}`;
    }
    return isSiteTitle(title) ? '' : title.slice(0, 120).trim();
  } catch { return ''; }
}

// 舊貼文一次性回填標題（KV 旗標控制，只跑一次）
async function backfillTitles(db, kv) {
  if (await kv.get('title_backfilled_v2')) return;
  const posts = (await db.prepare(
    `SELECT id, title, url, quote, text FROM posts
     WHERE deleted = 0 AND (title = '' OR title LIKE '(%)%' OR lower(title) IN
       ('facebook', 'instagram', 'threads', 'x', 'youtube', 'twitter', 'vimeo')
       OR lower(title) LIKE '% - youtube' OR lower(title) LIKE '% - facebook'
       OR lower(title) LIKE '% - instagram' OR lower(title) LIKE '% - threads')`).all()).results;
  for (const post of posts) {
    const derived = deriveTitle(post, { force: true });
    if (derived && derived !== post.title) {
      await db.prepare('UPDATE posts SET title = ? WHERE id = ?').bind(derived, post.id).run();
    }
  }
  await kv.put('title_backfilled_v2', '1');
}

// ---------- 帳號（email + 密碼，保留 friendbook 方式）----------

function requireSecret(env) {
  if (!env.AUTH_SECRET) {
    throw new HttpError(500, 'Worker 缺少密鑰 AUTH_SECRET（Cloudflare: wrangler secret put；rucloud: .dev.vars 或 rucloud secret put）');
  }
}
async function signup(request, env, db) {
  return handle(async () => {
    requireSecret(env);
    const { email, password, name } = await readJson(request);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || ''))) throw new HttpError(400, '請輸入正確的 email');
    if (String(password || '').length < 6) throw new HttpError(400, '密碼至少 6 個字');
    const handleName = String(name || '').trim().replace(/^@+/, '');
    if (!/^[a-z0-9_.]{2,20}$/i.test(handleName)) throw new HttpError(400, '帳號代號要是 2–20 個英數字、底線或點');
    const salt = randomHex(16);
    const hash = await hashPassword(password, salt);
    let result;
    try {
      result = await db.prepare(
        'INSERT INTO users (email, name, pass_hash, pass_salt) VALUES (?, ?, ?, ?)')
        .bind(String(email).toLowerCase(), handleName, hash, salt).run();
    } catch { throw new HttpError(400, '這個 email 或帳號代號已經有人用了'); }
    return json({ ok: true }, 200,
      { 'Set-Cookie': await sessionCookie(result.meta.last_row_id, env) });
  });
}
async function login(request, env, db) {
  return handle(async () => {
    requireSecret(env);
    const { email, password } = await readJson(request);
    const user = await db.prepare('SELECT * FROM users WHERE email = ?')
      .bind(String(email || '').toLowerCase()).first();
    if (!user || !user.pass_hash) throw new HttpError(400, 'email 或密碼不對（OAuth 帳號請用 Google/GitHub 登入）');
    const hash = await hashPassword(String(password || ''), user.pass_salt);
    if (!timingSafeEqual(hash, user.pass_hash)) throw new HttpError(400, 'email 或密碼不對');
    return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(user.id, env) });
  });
}
const logout = () => json({ ok: true }, 200,
  { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });

// ---------- 用戶等級與系統設定 ----------
const DEFAULT_SETTINGS = {
  basic_max_bytes: 1024, premium_max_bytes: 10240,
  basic_can_image: 0, premium_can_image: 1,
};
async function getSettings(db) {
  const rows = (await db.prepare('SELECT key, value FROM settings').all()
    .catch(() => ({ results: [] }))).results;
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in out) out[r.key] = Number(r.value);
  return out;
}
const isAdminUser = (env, user) => !!user && (user.is_admin === 1
  || String(env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase())
    .includes(String(user.email || '').toLowerCase()));
async function loadUser(db, userId) {
  return db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
}
async function limitsFor(db, env, user) {
  const settings = await getSettings(db);
  const premium = isAdminUser(env, user) || user.tier === 'premium';
  return {
    tier: premium ? 'premium' : 'basic',
    isAdmin: isAdminUser(env, user),
    maxBytes: premium ? settings.premium_max_bytes : settings.basic_max_bytes,
    canImage: premium ? !!settings.premium_can_image : !!settings.basic_can_image,
  };
}
const byteLen = (t) => new TextEncoder().encode(t).length;

async function mePayload(db, userId, env) {
  const user = await db.prepare(
    'SELECT id, name, display_name, avatar_url, bio, bio_public, email, tier, is_admin FROM users WHERE id = ?')
    .bind(userId).first();
  if (!user) throw new HttpError(401, '帳號不存在');
  const accounts = (await db.prepare(
    'SELECT provider, email FROM oauth_accounts WHERE user_id = ?').bind(userId).all()).results;
  const limits = env ? await limitsFor(db, env, user)
    : { tier: user.tier, isAdmin: !!user.is_admin, maxBytes: 0, canImage: false };
  return { user: { ...user, tier: limits.tier, is_admin: limits.isAdmin ? 1 : 0 },
           limits, oauthAccounts: accounts };
}

// ---------- 第三方 OAuth 登入（Google / GitHub）----------

const PROVIDERS = {
  google: {
    label: 'Google',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    extra: { prompt: 'select_account' },
  },
  github: {
    label: 'GitHub',
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    scope: 'read:user user:email',
    extra: {},
  },
};
const providerEnabled = (env, p) =>
  Boolean(env[`${p.toUpperCase()}_CLIENT_ID`] && env[`${p.toUpperCase()}_CLIENT_SECRET`]);

async function oauthLoginStart(request, env, provider) {
  return handle(async () => {
    requireSecret(env);
    if (!providerEnabled(env, provider)) {
      throw new HttpError(501, `${PROVIDERS[provider].label} 登入尚未設定（缺 ${provider.toUpperCase()}_CLIENT_ID/SECRET）`);
    }
    const url = new URL(request.url);
    const state = randomHex(24);
    await env.KV.put(`oauthstate:${state}`,
      JSON.stringify({ provider, next: safeNext(url.searchParams.get('next')) }),
      { expirationTtl: 600 });
    const params = new URLSearchParams({
      client_id: env[`${provider.toUpperCase()}_CLIENT_ID`],
      redirect_uri: `${publicOrigin(request, env)}/auth/${provider}/callback`,
      response_type: 'code',
      scope: PROVIDERS[provider].scope,
      state,
      ...PROVIDERS[provider].extra,
    });
    return Response.redirect(`${PROVIDERS[provider].authorize}?${params}`, 302);
  });
}

async function fetchProviderProfile(provider, accessToken) {
  const headers = { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' };
  if (provider === 'google') {
    const r = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers });
    if (!r.ok) throw new HttpError(502, '向 Google 取得使用者資料失敗');
    const u = await r.json();
    return {
      id: String(u.sub), email: u.email || '', emailVerified: Boolean(u.email_verified),
      displayName: u.name || '', avatarUrl: u.picture || '',
      handleHint: (u.email || '').split('@')[0],
    };
  }
  const gh = { ...headers, 'User-Agent': 'mybook' };
  const r = await fetch('https://api.github.com/user', { headers: gh });
  if (!r.ok) throw new HttpError(502, '向 GitHub 取得使用者資料失敗');
  const u = await r.json();
  let email = u.email || '';
  let emailVerified = false;
  const er = await fetch('https://api.github.com/user/emails', { headers: gh });
  if (er.ok) {
    const emails = await er.json();
    const primary = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified);
    if (primary) { email = primary.email; emailVerified = true; }
  }
  return {
    id: String(u.id), email, emailVerified,
    displayName: u.name || u.login || '', avatarUrl: u.avatar_url || '',
    handleHint: u.login || '',
  };
}

async function uniqueHandle(db, hint) {
  let base = String(hint || 'user').toLowerCase().replace(/[^a-z0-9_.]/g, '').slice(0, 16);
  if (base.length < 2) base = `user${base}`;
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? base : `${base}${randomHex(2)}`.slice(0, 20);
    const exists = await db.prepare('SELECT id FROM users WHERE name = ?').bind(candidate).first();
    if (!exists) return candidate;
  }
  return `user${randomHex(6)}`;
}

async function oauthLoginCallback(request, env, db, provider) {
  const url = new URL(request.url);
  const fail = (msg) => new Response(
    `<!doctype html><meta charset="utf-8"><title>mybook 登入失敗</title>` +
    `<p>${escHtml(msg)}</p><p><a href="/">回 mybook</a></p>`,
    { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  try {
    requireSecret(env);
    if (url.searchParams.get('error')) return fail(`${PROVIDERS[provider].label} 授權被取消或拒絕`);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state) return fail('缺少 code/state');
    const saved = await env.KV.get(`oauthstate:${state}`, 'json');
    await env.KV.delete(`oauthstate:${state}`);
    if (!saved || saved.provider !== provider) return fail('state 不正確或已過期，請重新登入');

    const tokenRes = await fetch(PROVIDERS[provider].token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: env[`${provider.toUpperCase()}_CLIENT_ID`],
        client_secret: env[`${provider.toUpperCase()}_CLIENT_SECRET`],
        code,
        grant_type: 'authorization_code',
        redirect_uri: `${publicOrigin(request, env)}/auth/${provider}/callback`,
      }),
    });
    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData.access_token) return fail('向第三方換取 access token 失敗');

    const profile = await fetchProviderProfile(provider, tokenData.access_token);
    let account = await db.prepare(
      'SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?')
      .bind(provider, profile.id).first();
    let userId = account?.user_id;
    if (!userId && profile.email && profile.emailVerified) {
      const existing = await db.prepare('SELECT id FROM users WHERE email = ?')
        .bind(profile.email.toLowerCase()).first();
      if (existing) userId = existing.id; // 已驗證 email 相同 → 綁定既有帳號
    }
    if (!userId) {
      if (!profile.email) return fail('第三方帳號沒有可用的 email，無法建立帳號');
      const handleName = await uniqueHandle(db, profile.handleHint);
      const created = await db.prepare(
        `INSERT INTO users (email, name, display_name, avatar_url) VALUES (?, ?, ?, ?)`)
        .bind(profile.email.toLowerCase(), handleName, profile.displayName, profile.avatarUrl).run();
      userId = created.meta.last_row_id;
    }
    await db.prepare(
      `INSERT INTO oauth_accounts (provider, provider_user_id, user_id, email) VALUES (?, ?, ?, ?)
       ON CONFLICT(provider, provider_user_id) DO UPDATE SET email = excluded.email`)
      .bind(provider, profile.id, userId, profile.email).run();
    await db.prepare(
      `UPDATE users SET display_name = CASE WHEN display_name = '' THEN ? ELSE display_name END,
                        avatar_url = CASE WHEN avatar_url = '' THEN ? ELSE avatar_url END
       WHERE id = ?`).bind(profile.displayName, profile.avatarUrl, userId).run();

    return new Response(null, {
      status: 302,
      headers: {
        Location: safeNext(saved.next),
        'Set-Cookie': await sessionCookie(userId, env),
      },
    });
  } catch (e) {
    return fail(e.message);
  }
}

// ---------- mybook 自己的 OAuth 授權伺服器（extension 用，PKCE）----------

function redirectUriAllowed(env, uri) {
  const extra = String(env.OAUTH_REDIRECT_URIS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (extra.includes(uri)) return true;
  let u;
  try { u = new URL(uri); } catch { return false; }
  if (u.protocol === 'https:' && u.hostname.endsWith('.chromiumapp.org')) return true;
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)) return true;
  return false;
}
function parseAuthorizeParams(request, env) {
  const q = new URL(request.url).searchParams;
  const params = {
    responseType: q.get('response_type') || '',
    clientId: q.get('client_id') || '',
    redirectUri: q.get('redirect_uri') || '',
    scope: (q.get('scope') || OAUTH_SCOPES.join(' ')).split(/\s+/).filter(Boolean),
    state: q.get('state') || '',
    codeChallenge: q.get('code_challenge') || '',
    codeChallengeMethod: q.get('code_challenge_method') || '',
  };
  if (params.responseType !== 'code') throw new HttpError(400, '只支援 response_type=code');
  if (params.clientId !== OAUTH_CLIENT_ID) throw new HttpError(400, '未知的 client_id');
  if (!redirectUriAllowed(env, params.redirectUri)) throw new HttpError(400, 'redirect_uri 不在允許清單');
  if (!params.scope.every((s) => OAUTH_SCOPES.includes(s))) throw new HttpError(400, 'scope 不正確');
  if (params.codeChallengeMethod !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(params.codeChallenge)) {
    throw new HttpError(400, '必須使用 PKCE S256');
  }
  return params;
}
async function oauthAuthorizePage(request, env, db) {
  const params = parseAuthorizeParams(request, env);
  const userId = await cookieUserId(request, env);
  if (!userId) {
    const next = encodeURIComponent(new URL(request.url).pathname + new URL(request.url).search);
    return Response.redirect(`${publicOrigin(request, env)}/?next=${next}`, 302);
  }
  const user = await db.prepare('SELECT name FROM users WHERE id = ?').bind(userId).first();
  const csrf = randomHex(24);
  await env.KV.put(`oauthcsrf:${csrf}`,
    JSON.stringify({ userId, params }), { expirationTtl: 600 });
  const scopeText = params.scope.map((s) => ({
    'profile:read': '讀取你的帳號資料',
    'posts:write': '以你的身分發佈書籤、區塊與截圖',
  }[s] || s)).join('、');
  const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>授權 mybook extension</title>
<style>body{font-family:system-ui,sans-serif;max-width:420px;margin:12vh auto;padding:24px}
button{font-size:16px;padding:10px 22px;border-radius:999px;border:1px solid #000;cursor:pointer}
.primary{background:#000;color:#fff}.row{display:flex;gap:12px;margin-top:24px}</style></head>
<body><h1>mybook</h1>
<p>Chrome extension 想以 <b>@${escHtml(user?.name || '')}</b> 的身分：${escHtml(scopeText)}。</p>
<form method="POST" action="/oauth/authorize">
<input type="hidden" name="csrf" value="${csrf}">
<div class="row"><button class="primary" name="decision" value="allow">允許</button>
<button name="decision" value="deny">拒絕</button></div></form></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
async function oauthAuthorizeSubmit(request, env) {
  const form = await request.formData();
  const csrf = String(form.get('csrf') || '');
  const saved = await env.KV.get(`oauthcsrf:${csrf}`, 'json');
  await env.KV.delete(`oauthcsrf:${csrf}`);
  if (!saved) throw new HttpError(400, '授權頁已過期，請重新操作');
  const userId = await cookieUserId(request, env);
  if (!userId || userId !== saved.userId) throw new HttpError(401, '登入狀態已變更，請重新登入');
  const { params } = saved;
  const back = new URL(params.redirectUri);
  if (params.state) back.searchParams.set('state', params.state);
  if (form.get('decision') !== 'allow') {
    back.searchParams.set('error', 'access_denied');
    return Response.redirect(back.toString(), 302);
  }
  const code = randomHex(32);
  await env.KV.put(`oauthcode:${await sha256Hex(code)}`, JSON.stringify({
    userId, clientId: params.clientId, redirectUri: params.redirectUri,
    scope: params.scope, codeChallenge: params.codeChallenge,
  }), { expirationTtl: 300 });
  back.searchParams.set('code', code);
  return Response.redirect(back.toString(), 302);
}
async function issueTokenPair(db, userId, clientId, scopes, familyId = randomHex(12)) {
  const access = `mb_at_${randomHex(32)}`;
  const refresh = `mb_rt_${randomHex(32)}`;
  const now = Date.now();
  await db.prepare(
    `INSERT INTO oauth_tokens (user_id, kind, token_hash, client_id, scopes, family_id, expires_at)
     VALUES (?, 'access', ?, ?, ?, ?, ?)`)
    .bind(userId, await sha256Hex(access), clientId, scopes.join(' '), familyId, now + ACCESS_TOKEN_MS).run();
  await db.prepare(
    `INSERT INTO oauth_tokens (user_id, kind, token_hash, client_id, scopes, family_id, expires_at)
     VALUES (?, 'refresh', ?, ?, ?, ?, ?)`)
    .bind(userId, await sha256Hex(refresh), clientId, scopes.join(' '), familyId, now + REFRESH_TOKEN_MS).run();
  return {
    access_token: access, token_type: 'Bearer',
    expires_in: Math.floor(ACCESS_TOKEN_MS / 1000),
    refresh_token: refresh, scope: scopes.join(' '),
  };
}
async function oauthToken(request, env, db) {
  return handle(async () => {
    let body = {};
    const type = request.headers.get('Content-Type') || '';
    if (type.includes('application/json')) body = await readJson(request);
    else body = Object.fromEntries(await request.formData());
    const grant = body.grant_type;
    if (grant === 'authorization_code') {
      const codeHash = await sha256Hex(String(body.code || ''));
      const saved = await env.KV.get(`oauthcode:${codeHash}`, 'json');
      await env.KV.delete(`oauthcode:${codeHash}`); // code 只能用一次
      if (!saved) throw new HttpError(400, 'invalid_grant: code 不正確或已過期');
      if (body.client_id && body.client_id !== saved.clientId) throw new HttpError(400, 'client_id 不符');
      if (body.redirect_uri && body.redirect_uri !== saved.redirectUri) throw new HttpError(400, 'redirect_uri 不符');
      const verifier = String(body.code_verifier || '');
      const challenge = b64url(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
      if (!timingSafeEqual(challenge, saved.codeChallenge)) throw new HttpError(400, 'PKCE 驗證失敗');
      return json(await issueTokenPair(db, saved.userId, saved.clientId, saved.scope));
    }
    if (grant === 'refresh_token') {
      const row = await db.prepare(
        `SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh' AND revoked = 0`)
        .bind(await sha256Hex(String(body.refresh_token || ''))).first();
      if (!row || (row.expires_at && row.expires_at < Date.now())) {
        throw new HttpError(400, 'invalid_grant: refresh token 不正確或已過期');
      }
      // rotation：舊 refresh 立即作廢，同 family 的 access 一併作廢
      await db.prepare('UPDATE oauth_tokens SET revoked = 1 WHERE family_id = ? AND family_id != ?')
        .bind(row.family_id, '').run();
      return json(await issueTokenPair(db, row.user_id, row.client_id,
        row.scopes.split(/\s+/).filter(Boolean), row.family_id));
    }
    throw new HttpError(400, '不支援的 grant_type');
  });
}
async function oauthRevoke(request, db) {
  return handle(async () => {
    let body = {};
    const type = request.headers.get('Content-Type') || '';
    if (type.includes('application/json')) body = await readJson(request);
    else body = Object.fromEntries(await request.formData().catch(() => new FormData()));
    const token = String(body.token || '');
    if (token) {
      const row = await db.prepare('SELECT family_id FROM oauth_tokens WHERE token_hash = ?')
        .bind(await sha256Hex(token)).first();
      if (row?.family_id) {
        await db.prepare('UPDATE oauth_tokens SET revoked = 1 WHERE family_id = ?').bind(row.family_id).run();
      } else {
        await db.prepare('UPDATE oauth_tokens SET revoked = 1 WHERE token_hash = ?')
          .bind(await sha256Hex(token)).run();
      }
    }
    return json({ ok: true });
  });
}

// ---------- 個人 token（extension OAuth 之外的備援）----------

async function createPersonalToken(request, db, auth) {
  return handle(async () => {
    if (auth.via !== 'cookie') throw new HttpError(403, '個人 token 只能在網頁登入後建立');
    const { name } = await readJson(request);
    const token = `mb_pat_${randomHex(32)}`;
    const r = await db.prepare(
      `INSERT INTO oauth_tokens (user_id, kind, token_hash, client_id, name, scopes, expires_at)
       VALUES (?, 'access', ?, 'personal', ?, ?, ?)`)
      .bind(auth.userId, await sha256Hex(token), String(name || 'personal').slice(0, 60),
        OAUTH_SCOPES.join(' '), Date.now() + 365 * 86400_000).run();
    return json({ id: r.meta.last_row_id, token, note: '只顯示這一次，請妥善保存' });
  });
}
async function listPersonalTokens(db, auth) {
  const rows = (await db.prepare(
    `SELECT id, name, client_id, scopes, expires_at, created_at, last_used_at
     FROM oauth_tokens WHERE user_id = ? AND kind = 'access' AND revoked = 0 ORDER BY id DESC`)
    .bind(auth.userId).all()).results;
  return json({ tokens: rows });
}
async function revokeTokenById(db, auth, id) {
  await db.prepare('UPDATE oauth_tokens SET revoked = 1 WHERE id = ? AND user_id = ?')
    .bind(id, auth.userId).run();
  return json({ ok: true });
}

// ---------- 圖片（截圖/貼圖，存 KV）----------

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const IMAGE_MAX = 5 * 1024 * 1024;

async function uploadImage(request, env, auth) {
  return handle(async () => {
    requireScope(auth, 'posts:write');
    const me = await loadUser(env.DB, auth.userId);
    if (!(await limitsFor(env.DB, env, me)).canImage) {
      throw new HttpError(403, '基本用戶不能貼圖，升級高等用戶後可貼圖');
    }
    const form = await request.formData().catch(() => { throw new HttpError(400, '格式不對'); });
    const file = form.get('image');
    if (!file || typeof file === 'string') throw new HttpError(400, '沒有收到圖片');
    const ext = IMAGE_TYPES[file.type];
    if (!ext) throw new HttpError(400, '只支援 jpeg / png / webp / gif');
    if (file.size > IMAGE_MAX) throw new HttpError(400, '圖片最大 5MB');
    const key = `img:p${auth.userId}-${Date.now().toString(36)}${randomHex(4)}.${ext}`;
    await env.KV.put(key, await file.arrayBuffer(),
      { metadata: { type: file.type, userId: auth.userId } });
    return json({ url: `/img/${key.slice(4)}` });
  });
}
async function serveImage(request, env, db, key, auth) {
  if (!/^[a-z0-9-]+\.(jpg|png|webp|gif)$/.test(key)) return json({ error: '找不到圖片' }, 404);
  const r = await env.KV.getWithMetadata(`img:${key}`, 'arrayBuffer');
  if (!r.value) return json({ error: '找不到圖片' }, 404);
  const ownerId = Number((key.match(/^p(\d+)-/) || [])[1]);
  const isOwner = auth && auth.userId === ownerId;
  let isPublic = false;
  if (!isOwner) {
    const posts = (await db.prepare(
      `SELECT * FROM posts WHERE image = ? AND deleted = 0`).bind(`/img/${key}`).all()).results;
    let viewable = false;
    for (const post of posts) {
      if (post.visibility === 'public') isPublic = true;
      if (await canViewPost(db, post, auth?.userId || null)) viewable = true;
    }
    if (!viewable) return json({ error: '找不到圖片' }, 404); // 私人/追蹤者截圖不外洩存在與否
  }
  const type = (r.metadata && r.metadata.type) || {
    jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  }[key.split('.').pop()] || 'application/octet-stream';
  return new Response(r.value, {
    headers: {
      'Content-Type': type,
      'Cache-Control': isPublic ? 'public, max-age=31536000, immutable' : 'private, max-age=3600',
    },
  });
}
async function verifyOwnImage(env, userId, url) {
  const u = String(url || '');
  if (!u) return '';
  const m = u.match(/^\/img\/(p(\d+)-[a-z0-9-]+\.(jpg|png|webp|gif))$/);
  if (!m) throw new HttpError(400, '圖片網址不對，請重新上傳');
  if (Number(m[2]) !== userId) throw new HttpError(403, '不能用其他帳號的圖片');
  if (!(await env.KV.get(`img:${m[1]}`))) throw new HttpError(400, '找不到上傳的圖片，請重新上傳');
  return u;
}

// ---------- 貼文 / 書籤 / 區塊 / 截圖 ----------

const POST_KINDS = ['note', 'bookmark', 'clip', 'screenshot'];
// 三級可見範圍：private 只有自己、followers 追蹤我的人、public 所有人
const VISIBILITIES = ['private', 'followers', 'public'];
const normalizeVisibility = (v) => (VISIBILITIES.includes(v) ? v : 'private'); // 預設私人
// followers = 追蹤作者的人（單向追蹤即可看）
async function isFollower(db, viewerId, authorId) {
  if (!viewerId || !authorId || viewerId === authorId) return false;
  const r = await db.prepare(
    'SELECT 1 AS x FROM follows WHERE follower_id = ? AND followee_id = ?')
    .bind(viewerId, authorId).first();
  return Boolean(r);
}
async function canViewPost(db, post, meId) {
  if (post.visibility === 'public') return true;
  if (!meId) return false;
  if (post.user_id === meId) return true;
  if (post.visibility === 'followers') return isFollower(db, meId, post.user_id);
  return false;
}
async function createPost(request, env, db, auth) {
  return handle(async () => {
    requireScope(auth, 'posts:write');
    const body = await readJson(request);
    const text = String(body.text || '').trim().slice(0, 10000);
    const rawTitle = String(body.title || '').trim().slice(0, 300);
    const quote = String(body.quote || '').trim().slice(0, 5000);
    const selector = String(body.selector || '').trim().slice(0, 500);
    let url = String(body.url || '').trim().slice(0, 2048);
    if (url) {
      let parsed;
      try { parsed = new URL(url); } catch { throw new HttpError(400, '網址格式不對'); }
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new HttpError(400, '只接受 http/https 網址');
      url = parsed.toString();
    }
    const me = await loadUser(db, auth.userId);
    const limits = await limitsFor(db, env, me);
    const totalBytes = byteLen(text) + byteLen(rawTitle) + byteLen(quote);
    if (totalBytes > limits.maxBytes) {
      throw new HttpError(400,
        `貼文太長：${totalBytes} bytes，${limits.tier === 'premium' ? '高等' : '基本'}用戶上限 ${limits.maxBytes} bytes`);
    }
    const image = await verifyOwnImage(env, auth.userId, body.image);
    if (image && !limits.canImage) throw new HttpError(403, '基本用戶不能貼圖，升級高等用戶後可貼圖');
    let kind = POST_KINDS.includes(body.kind) ? body.kind : '';
    if (!kind) kind = image && url ? 'screenshot' : quote ? 'clip' : url ? 'bookmark' : 'note';
    const visibility = normalizeVisibility(body.visibility);
    let title = rawTitle;
    if (!title && url) title = (await oembedTitle(url)) || title; // 手填標題不打 oEmbed、不覆蓋
    title = deriveTitle({ title, url, quote, text });
    if (!text && !url && !quote && !image) throw new HttpError(400, '寫點內容，或附上網址/區塊/截圖');
    const r = await db.prepare(
      `INSERT INTO posts (user_id, kind, title, url, quote, selector, text, image, visibility)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(auth.userId, kind, title, url, quote, selector, text, image, visibility).run();
    await saveTags(db, r.meta.last_row_id, text);
    const post = await db.prepare('SELECT * FROM posts WHERE id = ?').bind(r.meta.last_row_id).first();
    return json({
      id: post.id, tags: tagsOf(text),
      post: await decoratePost(db, env.KV, post, auth.userId),
    }, 201);
  });
}
async function getPost(db, env, meId, id) {
  return handle(async () => {
    const post = await db.prepare('SELECT * FROM posts WHERE id = ? AND deleted = 0').bind(id).first();
    if (!post || !(await canViewPost(db, post, meId))) {
      throw new HttpError(404, '找不到這篇貼文');
    }
    const comments = (await db.prepare(
      `SELECT c.id, c.text, c.created_at, u.name, u.id AS user_id
       FROM comments c JOIN users u ON u.id = c.user_id
       WHERE c.post_id = ? AND c.deleted = 0 ORDER BY c.id`).bind(id).all()).results;
    const viewKey = `views:${id}`;
    const views = Number(await env.KV.get(viewKey) || 0) + 1;
    await env.KV.put(viewKey, String(views), { expirationTtl: 86400 * 7 });
    return json({
      post: await decoratePost(db, env.KV, post, meId),
      comments: comments.map((c) => ({ ...c, mine: meId === c.user_id })),
      views,
    });
  });
}
async function deletePost(env, db, auth, id) {
  return handle(async () => {
    requireScope(auth, 'posts:write');
    const post = await db.prepare(
      'SELECT image FROM posts WHERE id = ? AND user_id = ? AND deleted = 0')
      .bind(id, auth.userId).first();
    if (!post) throw new HttpError(404, '找不到自己的這篇貼文');
    await db.prepare('UPDATE posts SET deleted = 1 WHERE id = ?').bind(id).run();
    await db.prepare('DELETE FROM post_tags WHERE post_id = ?').bind(id).run();
    await env.KV.delete(`like:${id}`);
    if (post.image.startsWith('/img/')) {
      await env.KV.delete(`img:${post.image.slice(5)}`).catch(() => {});
    }
    return json({ ok: true });
  });
}
async function visiblePostOr404(db, id, meId) {
  const post = await db.prepare(
    `SELECT * FROM posts WHERE id = ? AND deleted = 0`).bind(id).first();
  // 按讚/留言只限 public 與 followers，私人貼文不互動
  if (!post || post.visibility === 'private' || !(await canViewPost(db, post, meId))) {
    throw new HttpError(404, '找不到這篇貼文');
  }
  return post;
}
async function setVisibility(request, db, auth, id) {
  return handle(async () => {
    requireScope(auth, 'posts:write');
    const { visibility } = await readJson(request);
    if (!VISIBILITIES.includes(visibility)) throw new HttpError(400, '可見範圍不對');
    const post = await db.prepare(
      'SELECT id FROM posts WHERE id = ? AND user_id = ? AND deleted = 0')
      .bind(id, auth.userId).first();
    if (!post) throw new HttpError(404, '找不到自己的這篇貼文');
    await db.prepare('UPDATE posts SET visibility = ? WHERE id = ?').bind(visibility, id).run();
    return json({ ok: true, visibility });
  });
}
async function toggleLike(db, env, auth, id) {
  return handle(async () => {
    requireScope(auth, 'posts:write');
    await visiblePostOr404(db, id, auth.userId);
    const liked = await db.prepare('SELECT 1 AS x FROM likes WHERE post_id = ? AND user_id = ?')
      .bind(id, auth.userId).first();
    if (liked) {
      await db.prepare('DELETE FROM likes WHERE post_id = ? AND user_id = ?').bind(id, auth.userId).run();
    } else {
      await db.prepare('INSERT INTO likes (post_id, user_id) VALUES (?, ?)').bind(id, auth.userId).run();
      await bumpHot(env.KV, id);
    }
    return json({ liked: !liked, likes: await bumpLike(env.KV, id, liked ? -1 : 1) });
  });
}
async function createComment(request, db, auth, id) {
  return handle(async () => {
    requireScope(auth, 'posts:write');
    const { text } = await readJson(request);
    const body = String(text || '').trim().slice(0, 500);
    if (!body) throw new HttpError(400, '留言不能是空的');
    await visiblePostOr404(db, id, auth.userId);
    const r = await db.prepare('INSERT INTO comments (post_id, user_id, text) VALUES (?, ?, ?)')
      .bind(id, auth.userId, body).run();
    return json({ id: r.meta.last_row_id });
  });
}
async function deleteComment(db, auth, cid) {
  return handle(async () => {
    requireScope(auth, 'posts:write');
    const owned = await db.prepare(
      'SELECT id FROM comments WHERE id = ? AND user_id = ? AND deleted = 0')
      .bind(cid, auth.userId).first();
    if (!owned) throw new HttpError(404, '找不到這則留言');
    await db.prepare('UPDATE comments SET deleted = 1 WHERE id = ?').bind(cid).run();
    return json({ ok: true });
  });
}

// ---------- 動態牆 / 個人頁 / 熱門 ----------

async function feed(db, env, meId, tab, cursor, query, kind = '') {
  return handle(async () => {
    await backfillTitles(db, env.KV);
    const bind = [];
    let where = '';
    if (tab === 'followers') {
      // 追蹤者區：我追蹤的人的 followers 貼文 + 自己的 followers/public 貼文
      if (!meId) throw new HttpError(401, '請先登入');
      where = `AND ((p.visibility = 'followers' AND p.user_id IN (
                  SELECT followee_id FROM follows WHERE follower_id = ?))
                OR (p.user_id = ? AND p.visibility IN ('followers', 'public')))`;
      bind.push(meId, meId);
    } else if (tab === 'private') {
      if (!meId) throw new HttpError(401, '請先登入');
      where = `AND p.user_id = ? AND p.visibility = 'private'`;
      bind.push(meId);
      if (POST_KINDS.includes(kind)) { where += ' AND p.kind = ?'; bind.push(kind); }
    } else if (tab === 'following') {
      if (!meId) throw new HttpError(401, '請先登入');
      where = `AND p.user_id IN (SELECT followee_id FROM follows WHERE follower_id = ?)
               AND p.user_id != ?
               AND p.visibility IN ('public', 'followers')`;
      bind.push(meId, meId);
    } else if (tab === 'mine') {
      if (!meId) throw new HttpError(401, '請先登入');
      where = 'AND p.user_id = ?';
      bind.push(meId);
    } else if (tab === 'bookmarks') {
      if (!meId) throw new HttpError(401, '請先登入');
      where = `AND p.user_id = ? AND p.kind IN ('bookmark', 'clip', 'screenshot')`;
      bind.push(meId);
    } else {
      where = `AND p.visibility = 'public'`;
    }
    if (query) {
      await backfillTags(db, env.KV);
      const q = query.trim().slice(0, 200);
      if (q.startsWith('#') && q.length > 1 && !/\s/.test(q)) {
        where += ` AND p.id IN (SELECT post_id FROM post_tags WHERE tag = ?)`;
        bind.push(q.slice(1).toLowerCase());
      } else {
        for (const word of q.split(/\s+/).filter(Boolean).slice(0, 5)) {
          const like = `%${word.replace(/[%_\\]/g, '\\$&')}%`;
          where += ` AND (p.text LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\'
                     OR p.url LIKE ? ESCAPE '\\' OR p.quote LIKE ? ESCAPE '\\'
                     OR p.id IN (SELECT post_id FROM post_tags WHERE tag LIKE ? ESCAPE '\\'))`;
          bind.push(like, like, like, like, like);
        }
      }
    }
    if (cursor) { where += ' AND p.id < ?'; bind.push(cursor); }
    const rows = (await db.prepare(
      `SELECT p.* FROM posts p WHERE p.deleted = 0 ${where}
       ORDER BY p.id DESC LIMIT ?`).bind(...bind, PAGE_SIZE + 1).all()).results;
    const hasMore = rows.length > PAGE_SIZE;
    const list = rows.slice(0, PAGE_SIZE);
    return json({
      posts: await Promise.all(list.map((p) => decoratePost(db, env.KV, p, meId))),
      nextCursor: hasMore ? list[list.length - 1].id : null,
    });
  });
}
async function toggleFollow(db, auth, target) {
  return handle(async () => {
    requireScope(auth, 'posts:write');
    if (target === auth.userId) throw new HttpError(400, '不能追蹤自己');
    const exists = await db.prepare('SELECT id FROM users WHERE id = ?').bind(target).first();
    if (!exists) throw new HttpError(404, '找不到這位使用者');
    const followed = await db.prepare(
      'SELECT 1 AS x FROM follows WHERE follower_id = ? AND followee_id = ?')
      .bind(auth.userId, target).first();
    if (followed) {
      await db.prepare('DELETE FROM follows WHERE follower_id = ? AND followee_id = ?')
        .bind(auth.userId, target).run();
    } else {
      await db.prepare('INSERT INTO follows (follower_id, followee_id) VALUES (?, ?)')
        .bind(auth.userId, target).run();
    }
    return json({ following: !followed });
  });
}
async function profile(db, env, meId, name) {
  return handle(async () => {
    const user = await db.prepare(
      'SELECT id, name, display_name, avatar_url, bio, bio_public FROM users WHERE name = ?')
      .bind(decodeURIComponent(name).replace(/^@+/, '')).first();
    if (!user) throw new HttpError(404, '找不到這位使用者');
    const isMe = meId === user.id;
    // 基本資料不公開：只有自己看得到，對別人回空字串不洩漏內容
    if (!isMe && !user.bio_public) user.bio = '';
    const viewerIsFollower = isMe ? false : await isFollower(db, meId, user.id);
    const visList = isMe ? VISIBILITIES : viewerIsFollower ? ['public', 'followers'] : ['public'];
    const posts = (await db.prepare(
      `SELECT * FROM posts WHERE user_id = ? AND deleted = 0
       AND visibility IN (${visList.map(() => '?').join(',')})
       ORDER BY id DESC LIMIT 30`).bind(user.id, ...visList).all()).results;
    const followers = await db.prepare('SELECT COUNT(*) AS n FROM follows WHERE followee_id = ?')
      .bind(user.id).first();
    const followingN = await db.prepare('SELECT COUNT(*) AS n FROM follows WHERE follower_id = ?')
      .bind(user.id).first();
    const meFollows = meId
      ? await db.prepare('SELECT 1 AS x FROM follows WHERE follower_id = ? AND followee_id = ?')
          .bind(meId, user.id).first()
      : null;
    return json({
      user, followers: followers.n, following: followingN.n,
      meFollows: !!meFollows, isMe, isFollower: viewerIsFollower,
      posts: await Promise.all(posts.map((p) => decoratePost(db, env.KV, p, meId))),
    });
  });
}
async function updateBio(request, db, env, auth) {
  return handle(async () => {
    requireScope(auth, 'posts:write');
    const body = await readJson(request);
    const me = await loadUser(db, auth.userId);
    if (!me) throw new HttpError(401, '帳號不存在');
    const bio = body.bio === undefined ? String(me.bio || '') : String(body.bio || '');
    const rawPublic = body.bioPublic !== undefined ? body.bioPublic : body.bio_public;
    const bioPublic = rawPublic === undefined ? (me.bio_public ? 1 : 0) : (rawPublic ? 1 : 0);
    const limits = await limitsFor(db, env, me);
    const bytes = byteLen(bio);
    if (bytes > limits.maxBytes) {
      throw new HttpError(400,
        `基本資料太長：${bytes} bytes，${limits.tier === 'premium' ? '高等' : '基本'}用戶上限 ${limits.maxBytes} bytes`);
    }
    // 只更新自己的 bio（以登入身分為準，不接受指定他人）
    await db.prepare('UPDATE users SET bio = ?, bio_public = ? WHERE id = ?')
      .bind(bio, bioPublic, auth.userId).run();
    return json({ bio, bioPublic: !!bioPublic, bio_public: bioPublic });
  });
}
async function requireAdmin(db, env, meId) {
  const user = meId ? await loadUser(db, meId) : null;
  if (!isAdminUser(env, user)) throw new HttpError(403, '需要管理員權限');
  return user;
}
async function adminUsers(db, env, meId) {
  return handle(async () => {
    await requireAdmin(db, env, meId);
    const users = (await db.prepare(
      `SELECT u.id, u.email, u.name, u.display_name, u.tier, u.is_admin, u.created_at,
              (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.deleted = 0) AS posts
       FROM users u ORDER BY u.id`).all()).results;
    return json({ users: users.map((u) => ({ ...u, is_admin: isAdminUser(env, u) ? 1 : 0 })),
                  settings: await getSettings(db) });
  });
}
async function adminUpdateUser(request, db, env, meId, id) {
  return handle(async () => {
    const admin = await requireAdmin(db, env, meId);
    const body = await readJson(request);
    const target = await loadUser(db, id);
    if (!target) throw new HttpError(404, '找不到用戶');
    if (body.tier !== undefined) {
      if (!['basic', 'premium'].includes(body.tier)) throw new HttpError(400, 'tier 不對');
      await db.prepare('UPDATE users SET tier = ? WHERE id = ?').bind(body.tier, id).run();
    }
    if (body.isAdmin !== undefined) {
      if (id === admin.id && !body.isAdmin) throw new HttpError(400, '不能取消自己的管理員');
      await db.prepare('UPDATE users SET is_admin = ? WHERE id = ?')
        .bind(body.isAdmin ? 1 : 0, id).run();
    }
    return json({ ok: true });
  });
}
async function adminUpdateSettings(request, db, env, meId) {
  return handle(async () => {
    await requireAdmin(db, env, meId);
    const body = await readJson(request);
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (body[key] === undefined) continue;
      const value = Math.max(0, Math.min(1024 * 1024, Math.floor(Number(body[key]) || 0)));
      await db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .bind(key, String(value)).run();
    }
    return json({ settings: await getSettings(db) });
  });
}
async function tagList(db, env, meId, zone) {
  return handle(async () => {
    await backfillTags(db, env.KV);
    let where; const bind = [];
    if (zone === 'private') {
      if (!meId) throw new HttpError(401, '請先登入');
      where = `p.user_id = ? AND p.visibility = 'private'`; bind.push(meId);
    } else if (zone === 'followers') {
      if (!meId) throw new HttpError(401, '請先登入');
      where = `((p.visibility = 'followers' AND p.user_id IN (
                  SELECT followee_id FROM follows WHERE follower_id = ?))
                OR (p.user_id = ? AND p.visibility IN ('followers', 'public')))`;
      bind.push(meId, meId);
    } else {
      where = `p.visibility = 'public'`;
    }
    const rows = (await db.prepare(
      `SELECT t.tag AS tag, COUNT(*) AS n FROM post_tags t
       JOIN posts p ON p.id = t.post_id
       WHERE p.deleted = 0 AND ${where}
       GROUP BY t.tag ORDER BY n DESC, t.tag LIMIT 30`).bind(...bind).all()).results;
    return json({ tags: rows });
  });
}
async function hot(db, env) {
  return handle(async () => {
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rank = await env.KV.get(`hot:${day}`, 'json') || {};
    const posts = [];
    for (const id of Object.keys(rank).map(Number)) {
      const p = await db.prepare(
        `SELECT * FROM posts WHERE id = ? AND deleted = 0 AND visibility = 'public'`).bind(id).first();
      if (p) posts.push(await decoratePost(db, env.KV, p, null));
    }
    return json({ posts });
  });
}

// ---------- 私訊（DM）----------

const dmMessage = (m) => ({
  id: m.id, senderId: m.sender_id, recipientId: m.recipient_id,
  text: m.text, createdAt: m.created_at, readAt: m.read_at,
});
async function dmTarget(db, auth, name) {
  const user = await db.prepare(
    'SELECT id, name, display_name, avatar_url FROM users WHERE name = ?')
    .bind(decodeURIComponent(name).replace(/^@+/, '')).first();
  if (!user) throw new HttpError(404, '找不到這位使用者');
  if (user.id === auth.userId) throw new HttpError(400, '不能傳私訊給自己');
  return user;
}
async function dmConversations(db, auth) {
  return handle(async () => {
    requireScope(auth, 'profile:read');
    const me = auth.userId;
    const rows = (await db.prepare(
      `WITH conv AS (
         SELECT CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS other_id,
                MAX(id) AS last_id,
                SUM(CASE WHEN recipient_id = ? AND read_at IS NULL THEN 1 ELSE 0 END) AS unread
         FROM messages WHERE sender_id = ? OR recipient_id = ?
         GROUP BY other_id)
       SELECT u.id AS uid, u.name AS uname, u.display_name, u.avatar_url,
              m.text AS lastText, m.created_at AS lastAt, c.unread AS unread
       FROM conv c
       JOIN users u ON u.id = c.other_id
       JOIN messages m ON m.id = c.last_id
       ORDER BY m.id DESC`).bind(me, me, me, me).all()).results;
    return json({
      conversations: rows.map((r) => ({
        user: { id: r.uid, name: r.uname, display_name: r.display_name, avatar_url: r.avatar_url },
        lastText: r.lastText, lastAt: r.lastAt, unread: r.unread,
      })),
    });
  });
}
async function dmUnread(db, auth) {
  return handle(async () => {
    requireScope(auth, 'profile:read');
    const row = await db.prepare(
      'SELECT COUNT(*) AS n FROM messages WHERE recipient_id = ? AND read_at IS NULL')
      .bind(auth.userId).first();
    return json({ unread: row.n });
  });
}
async function dmThread(db, auth, name) {
  return handle(async () => {
    requireScope(auth, 'profile:read');
    const other = await dmTarget(db, auth, name);
    await db.prepare(
      `UPDATE messages SET read_at = datetime('now')
       WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL`)
      .bind(other.id, auth.userId).run();
    const rows = (await db.prepare(
      `SELECT * FROM messages
       WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
       ORDER BY id DESC LIMIT 100`)
      .bind(auth.userId, other.id, other.id, auth.userId).all()).results;
    return json({ user: other, messages: rows.reverse().map(dmMessage) });
  });
}
async function dmSend(request, db, auth, name) {
  return handle(async () => {
    requireScope(auth, 'posts:write');
    const other = await dmTarget(db, auth, name);
    const { text } = await readJson(request);
    const body = String(text || '').trim();
    if (!body) throw new HttpError(400, '私訊不能是空的');
    if ([...body].length > 2000) throw new HttpError(400, '私訊最長 2000 字');
    const r = await db.prepare(
      'INSERT INTO messages (sender_id, recipient_id, text) VALUES (?, ?, ?)')
      .bind(auth.userId, other.id, body).run();
    const row = await db.prepare('SELECT * FROM messages WHERE id = ?')
      .bind(r.meta.last_row_id).first();
    return json({ message: dmMessage(row) });
  });
}

// ---------- 路由 ----------

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    const db = env.DB;
    const respond = (r) => withCors(request, r);

    if (request.method === 'OPTIONS' && (p.startsWith('/api/') || p.startsWith('/oauth/'))) {
      return respond(new Response(null, { status: 204 }));
    }
    if (!db) return respond(json({ error: 'Worker 缺少 D1 綁定 DB' }, 500));
    if (!env.KV) return respond(json({ error: 'Worker 缺少 KV 綁定 KV' }, 500));

    // PWA share target / 書籤小工具入口：帶著參數回首頁開撰寫視窗
    if (p === '/share') {
      return Response.redirect(`${publicOrigin(request, env)}/${url.search}`, 302);
    }
    if (p === '/.well-known/oauth-authorization-server') {
      const origin = publicOrigin(request, env);
      return respond(json({
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        revocation_endpoint: `${origin}/oauth/revoke`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        scopes_supported: OAUTH_SCOPES,
        token_endpoint_auth_methods_supported: ['none'],
      }));
    }
    if (p === '/api/health') {
      return respond(json({
        ok: true, app: 'mybook',
        providers: { google: providerEnabled(env, 'google'), github: providerEnabled(env, 'github') },
      }));
    }
    if (p === '/api/auth/providers') {
      return respond(json({
        google: providerEnabled(env, 'google'),
        github: providerEnabled(env, 'github'),
      }));
    }
    if (p === '/api/signup' && request.method === 'POST') return respond(await signup(request, env, db));
    if (p === '/api/login' && request.method === 'POST') return respond(await login(request, env, db));
    if (p === '/api/logout' && request.method === 'POST') return respond(logout());

    const social = p.match(/^\/auth\/(google|github)$/);
    if (social && request.method === 'GET') return oauthLoginStart(request, env, social[1]);
    const socialCb = p.match(/^\/auth\/(google|github)\/callback$/);
    if (socialCb && request.method === 'GET') return oauthLoginCallback(request, env, db, socialCb[1]);

    if (p === '/oauth/authorize' && request.method === 'GET') {
      return handle(() => oauthAuthorizePage(request, env, db));
    }
    if (p === '/oauth/authorize' && request.method === 'POST') {
      return handle(() => oauthAuthorizeSubmit(request, env));
    }
    if (p === '/oauth/token' && request.method === 'POST') return respond(await oauthToken(request, env, db));
    if (p === '/oauth/revoke' && request.method === 'POST') return respond(await oauthRevoke(request, db));

    const auth = await authContext(request, env, db);
    const meId = auth?.userId || null;
    try { checkCsrf(request, auth); } catch (e) { return respond(json({ error: e.message }, e.status)); }

    const ia = p.match(/^\/img\/([a-z0-9-]+\.(jpg|png|webp|gif))$/);
    if (ia && request.method === 'GET') return serveImage(request, env, db, ia[1], auth);

    // 公開端點
    if (p === '/api/feed') {
      return respond(await feed(db, env, meId, url.searchParams.get('tab') || 'recommend',
        url.searchParams.get('cursor') ? Number(url.searchParams.get('cursor')) : null,
        url.searchParams.get('q') || '', url.searchParams.get('kind') || ''));
    }
    const postMatch = p.match(/^\/api\/posts\/(\d+)$/);
    if (postMatch && request.method === 'GET') return respond(await getPost(db, env, meId, Number(postMatch[1])));
    const profileMatch = p.match(/^\/api\/(?:u|users)\/(.+)$/);
    if (profileMatch && request.method === 'GET') return respond(await profile(db, env, meId, profileMatch[1]));
    if (p === '/api/admin/users' && request.method === 'GET') {
      return respond(await adminUsers(db, env, meId));
    }
    const adminUserMatch = p.match(/^\/api\/admin\/users\/(\d+)$/);
    if (adminUserMatch && request.method === 'PATCH') {
      return respond(await adminUpdateUser(request, db, env, meId, Number(adminUserMatch[1])));
    }
    if (p === '/api/admin/settings' && request.method === 'PUT') {
      return respond(await adminUpdateSettings(request, db, env, meId));
    }
    if (p === '/api/hot') return respond(await hot(db, env));
    if (p === '/api/tags') {
      return respond(await tagList(db, env, meId, url.searchParams.get('zone') || 'plaza'));
    }

    if (p === '/api/me') {
      // 未登入的網頁訪客回 200 {user:null}，避免 console 出現 401 噪音；
      // 帶了 Bearer token 但無效（extension）仍回 401，讓它知道要重新登入
      if (!auth) {
        const hasBearer = /^Bearer\s+/i.test(request.headers.get('authorization') || '');
        return respond(hasBearer ? json({ error: '請先登入' }, 401) : json({ user: null }));
      }
      return respond(await handle(async () => {
        requireScope(auth, 'profile:read');
        return json(await mePayload(db, auth.userId, env));
      }));
    }
    if (!auth) return respond(json({ error: '請先登入' }, 401));

    if (p === '/api/me/bio' && (request.method === 'PATCH' || request.method === 'PUT')) {
      return respond(await updateBio(request, db, env, auth));
    }
    if (p === '/api/upload' && request.method === 'POST') return respond(await uploadImage(request, env, auth));
    if ((p === '/api/posts' || p === '/api/clips' || p === '/api/bookmarks') && request.method === 'POST') {
      return respond(await createPost(request, env, db, auth));
    }
    if (postMatch && request.method === 'DELETE') return respond(await deletePost(env, db, auth, Number(postMatch[1])));
    const visMatch = p.match(/^\/api\/posts\/(\d+)\/visibility$/);
    if (visMatch && request.method === 'PATCH') return respond(await setVisibility(request, db, auth, Number(visMatch[1])));
    const likeMatch = p.match(/^\/api\/posts\/(\d+)\/like$/);
    if (likeMatch && request.method === 'POST') return respond(await toggleLike(db, env, auth, Number(likeMatch[1])));
    const commentMatch = p.match(/^\/api\/posts\/(\d+)\/comments$/);
    if (commentMatch && request.method === 'POST') return respond(await createComment(request, db, auth, Number(commentMatch[1])));
    const commentDel = p.match(/^\/api\/comments\/(\d+)$/);
    if (commentDel && request.method === 'DELETE') return respond(await deleteComment(db, auth, Number(commentDel[1])));
    const followMatch = p.match(/^\/api\/follow\/(\d+)$/);
    if (followMatch && request.method === 'POST') return respond(await toggleFollow(db, auth, Number(followMatch[1])));
    if (p === '/api/messages' && request.method === 'GET') return respond(await dmConversations(db, auth));
    if (p === '/api/messages/unread' && request.method === 'GET') return respond(await dmUnread(db, auth));
    const dmMatch = p.match(/^\/api\/messages\/([^/]+)$/);
    if (dmMatch && request.method === 'GET') return respond(await dmThread(db, auth, dmMatch[1]));
    if (dmMatch && request.method === 'POST') return respond(await dmSend(request, db, auth, dmMatch[1]));
    if (p === '/api/tokens' && request.method === 'POST') return respond(await createPersonalToken(request, db, auth));
    if (p === '/api/tokens' && request.method === 'GET') return respond(await listPersonalTokens(db, auth));
    const tokenMatch = p.match(/^\/api\/tokens\/(\d+)$/);
    if (tokenMatch && request.method === 'DELETE') return respond(await revokeTokenById(db, auth, Number(tokenMatch[1])));

    if (p.startsWith('/api/') || p.startsWith('/oauth/') || p.startsWith('/auth/')) {
      return respond(json({ error: '找不到這個端點' }, 404));
    }
    if (!env.ASSETS) return json({ error: '缺少 ASSETS 綁定' }, 500);
    return env.ASSETS.fetch(request);
  },
};
