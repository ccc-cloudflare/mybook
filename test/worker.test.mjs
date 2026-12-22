// mybook 整合測試：mock D1（node:sqlite）+ KV，直接呼叫 Worker fetch。
// 不需要網路、Cloudflare 帳號或 rucloud；第三方 OAuth 以 mock fetch 代替。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync } from 'node:fs';
import worker from '../src/worker.js';

const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');

function makeEnv() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  const DB = {
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args.map((a) => a ?? null); return this; },
        async first() { return sqlite.prepare(sql).get(...this.args) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...this.args) }; },
        async run() {
          const r = sqlite.prepare(sql).run(...this.args);
          return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
        },
      };
    },
  };
  const store = new Map();
  const KV = {
    async get(key, type) {
      const entry = store.get(key);
      if (!entry) return null;
      if (type === 'json') return JSON.parse(entry.value);
      if (type === 'arrayBuffer') return entry.value;
      return entry.value;
    },
    async put(key, value, opts = {}) { store.set(key, { value, metadata: opts.metadata }); },
    async delete(key) { store.delete(key); },
    async getWithMetadata(key) {
      const entry = store.get(key);
      return entry ? { value: entry.value, metadata: entry.metadata } : { value: null, metadata: null };
    },
  };
  return {
    DB, KV,
    AUTH_SECRET: 'test-secret',
    GOOGLE_CLIENT_ID: 'google-id', GOOGLE_CLIENT_SECRET: 'google-secret',
    GITHUB_CLIENT_ID: 'github-id', GITHUB_CLIENT_SECRET: 'github-secret',
    ASSETS: { fetch: async () => new Response('<html>mybook</html>', { headers: { 'Content-Type': 'text/html' } }) },
  };
}

const BASE = 'https://mybook.example.com';
async function call(env, path, { method = 'GET', body, cookie, bearer, headers = {} } = {}) {
  const h = { ...headers };
  if (cookie) h.Cookie = cookie;
  if (bearer) h.Authorization = `Bearer ${bearer}`;
  let payload = body;
  if (body && !(body instanceof FormData) && !(body instanceof URLSearchParams)) {
    h['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  return worker.fetch(new Request(BASE + path, { method, headers: h, body: payload }), env);
}
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
async function signup(env, email = 'kevin@example.com', name = 'kevin') {
  const res = await call(env, '/api/signup', { method: 'POST', body: { email, password: 'secret1', name } });
  assert.equal(res.status, 200);
  return cookieOf(res);
}

test('書籤/私人貼文/搜尋與可見範圍', async () => {
  const env = makeEnv();
  const cookie = await signup(env);
  const pub = await call(env, '/api/bookmarks', {
    method: 'POST', cookie,
    body: { kind: 'bookmark', title: 'Lean 官網', url: 'https://lean-lang.org', text: '好站 #lean', visibility: 'public' },
  });
  assert.equal(pub.status, 201);
  const priv = await call(env, '/api/clips', {
    method: 'POST', cookie,
    body: { kind: 'clip', title: '私人頁', url: 'https://example.com/a', quote: '秘密區塊', visibility: 'private' },
  });
  const privId = (await priv.json()).id;

  // 未指定可見範圍預設私人
  const defaulted = await call(env, '/api/posts', {
    method: 'POST', cookie, body: { kind: 'note', text: '沒指定範圍' },
  });
  assert.equal((await defaulted.json()).post.visibility, 'private');

  const guestMe = await call(env, '/api/me');
  assert.equal(guestMe.status, 200);
  assert.equal((await guestMe.json()).user, null);
  assert.equal((await call(env, '/api/me', { bearer: 'invalid-token' })).status, 401);
  const guestFeed = await (await call(env, '/api/feed')).json();
  assert.equal(guestFeed.posts.length, 1);
  assert.equal(guestFeed.posts[0].kind, 'bookmark');

  const mine = await (await call(env, '/api/feed?tab=mine', { cookie })).json();
  assert.equal(mine.posts.length, 3);
  const bookmarks = await (await call(env, '/api/feed?tab=bookmarks', { cookie })).json();
  assert.equal(bookmarks.posts.length, 2);

  const search = await (await call(env, '/api/feed?q=lean-lang')).json();
  assert.equal(search.posts.length, 1);

  assert.equal((await call(env, `/api/posts/${privId}`)).status, 404);
  assert.equal((await call(env, `/api/posts/${privId}`, { cookie })).status, 200);
  assert.equal((await call(env, `/api/posts/${privId}/like`, { method: 'POST', cookie })).status, 404);
});

test('三級可見範圍：私人/追蹤者/公開', async () => {
  const env = makeEnv();
  const author = await signup(env, 'author@example.com', 'author');
  const follower = await signup(env, 'fan@example.com', 'fan');
  const stranger = await signup(env, 'stranger@example.com', 'stranger');
  const authorId = (await (await call(env, '/api/me', { cookie: author })).json()).user.id;
  await call(env, `/api/follow/${authorId}`, { method: 'POST', cookie: follower });

  const followersPost = await call(env, '/api/posts', {
    method: 'POST', cookie: author,
    body: { kind: 'note', text: '追蹤者可見內容', visibility: 'followers' },
  });
  assert.equal(followersPost.status, 201);
  const followersId = (await followersPost.json()).id;
  const priv = await call(env, '/api/posts', {
    method: 'POST', cookie: author,
    body: { kind: 'bookmark', url: 'https://example.com/secret', visibility: 'private' },
  });
  const privId = (await priv.json()).id;

  // 單篇：訪客/陌生人 404，追蹤者與作者 200
  assert.equal((await call(env, `/api/posts/${followersId}`)).status, 404);
  assert.equal((await call(env, `/api/posts/${followersId}`, { cookie: stranger })).status, 404);
  assert.equal((await call(env, `/api/posts/${followersId}`, { cookie: follower })).status, 200);
  assert.equal((await call(env, `/api/posts/${followersId}`, { cookie: author })).status, 200);

  // 追蹤者區 feed：追蹤者看得到，公開廣場看不到
  const circle = await (await call(env, '/api/feed?tab=followers', { cookie: follower })).json();
  assert.deepEqual(circle.posts.map((x) => x.id), [followersId]);
  const plaza = await (await call(env, '/api/feed?tab=recommend')).json();
  assert.equal(plaza.posts.length, 0);
  const strangerCircle = await (await call(env, '/api/feed?tab=followers', { cookie: stranger })).json();
  assert.equal(strangerCircle.posts.length, 0);

  // 私人區 feed 與類型篩選
  const privateZone = await (await call(env, '/api/feed?tab=private', { cookie: author })).json();
  assert.deepEqual(privateZone.posts.map((x) => x.id), [privId]);
  const privateNotes = await (await call(env, '/api/feed?tab=private&kind=note', { cookie: author })).json();
  assert.equal(privateNotes.posts.length, 0);

  // 按讚：追蹤者可以，陌生人不行
  assert.equal((await call(env, `/api/posts/${followersId}/like`, { method: 'POST', cookie: follower })).status, 200);
  assert.equal((await call(env, `/api/posts/${followersId}/like`, { method: 'POST', cookie: stranger })).status, 404);

  // 個人頁：追蹤者看到追蹤者貼文，陌生人看不到
  const profileFan = await (await call(env, '/api/u/author', { cookie: follower })).json();
  assert.equal(profileFan.isFollower, true);
  assert.deepEqual(profileFan.posts.map((x) => x.id), [followersId]);
  const profileStranger = await (await call(env, '/api/u/author', { cookie: stranger })).json();
  assert.equal(profileStranger.posts.length, 0);

  // 移動貼文：私人 -> 追蹤者區後追蹤者可看；別人不能改
  assert.equal((await call(env, `/api/posts/${privId}/visibility`, {
    method: 'PATCH', cookie: stranger, body: { visibility: 'public' },
  })).status, 404);
  assert.equal((await call(env, `/api/posts/${privId}/visibility`, {
    method: 'PATCH', cookie: author, body: { visibility: 'followers' },
  })).status, 200);
  assert.equal((await call(env, `/api/posts/${privId}`, { cookie: follower })).status, 200);
});

test('hashtag 檢索與全文檢索', async () => {
  const env = makeEnv();
  const cookie = await signup(env);
  await call(env, '/api/posts', {
    method: 'POST', cookie,
    body: { text: 'Lean 證明筆記 #Lean #待讀', visibility: 'private' },
  });
  await call(env, '/api/posts', {
    method: 'POST', cookie,
    body: { text: 'Rust 效能 #rust', url: 'https://example.com/rust', visibility: 'private' },
  });
  await call(env, '/api/posts', {
    method: 'POST', cookie,
    body: { text: '公開的 Lean 文章 #lean', visibility: 'public' },
  });

  // #標籤精準篩選，範圍跟著區
  const privTag = await (await call(env, '/api/feed?tab=private&q=%23lean', { cookie })).json();
  assert.equal(privTag.posts.length, 1);
  assert.deepEqual(privTag.posts[0].tags, ['lean', '待讀']);
  const plazaTag = await (await call(env, '/api/feed?tab=recommend&q=%23lean')).json();
  assert.equal(plazaTag.posts.length, 1);
  assert.equal(plazaTag.posts[0].visibility, 'public');

  // 全文檢索多關鍵字 AND，涵蓋標題/內文/網址/標籤
  const multi = await (await call(env, '/api/feed?tab=private&q=Lean%20證明', { cookie })).json();
  assert.equal(multi.posts.length, 1);
  const byTagWord = await (await call(env, '/api/feed?tab=private&q=待讀', { cookie })).json();
  assert.equal(byTagWord.posts.length, 1);
  const noMatch = await (await call(env, '/api/feed?tab=private&q=Lean%20效能', { cookie })).json();
  assert.equal(noMatch.posts.length, 0);

  // 標籤列依區統計
  const tags = await (await call(env, '/api/tags?zone=private', { cookie })).json();
  assert.deepEqual(tags.tags.map((t) => t.tag).sort(), ['lean', 'rust', '待讀']);
  const plazaTags = await (await call(env, '/api/tags?zone=plaza')).json();
  assert.deepEqual(plazaTags.tags, [{ tag: 'lean', n: 1 }]);
});

test('OAuth 授權伺服器：PKCE、token 輪換、撤銷、CORS', async () => {
  const env = makeEnv();
  const cookie = await signup(env);
  const verifier = 'v'.repeat(64);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = Buffer.from(digest).toString('base64url');
  const redirectUri = 'https://abcdefgh.chromiumapp.org/oauth';

  async function authorize() {
    const q = new URLSearchParams({
      response_type: 'code', client_id: 'mybook-extension', redirect_uri: redirectUri,
      scope: 'profile:read posts:write', state: 'xyz',
      code_challenge: challenge, code_challenge_method: 'S256',
    });
    const page = await call(env, `/oauth/authorize?${q}`, { cookie });
    assert.equal(page.status, 200);
    const csrf = (await page.text()).match(/name="csrf" value="([0-9a-f]+)"/)[1];
    const submit = await call(env, '/oauth/authorize', {
      method: 'POST', cookie,
      body: new URLSearchParams({ csrf, decision: 'allow' }),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(submit.status, 302);
    const back = new URL(submit.headers.get('location'));
    assert.equal(back.searchParams.get('state'), 'xyz');
    return back.searchParams.get('code');
  }

  // 未登入先導去登入頁並帶 next
  const anon = await call(env, `/oauth/authorize?response_type=code&client_id=mybook-extension&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${challenge}&code_challenge_method=S256`);
  assert.equal(anon.status, 302);
  assert.match(anon.headers.get('location'), /next=/);

  // 錯誤 verifier 失敗
  const badCode = await authorize();
  const bad = await call(env, '/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code: badCode, client_id: 'mybook-extension',
      redirect_uri: redirectUri, code_verifier: 'wrong-verifier-wrong-verifier-wrong-verifier-1234',
    }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(bad.status, 400);

  const code = await authorize();
  const tokenRes = await call(env, '/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, client_id: 'mybook-extension',
      redirect_uri: redirectUri, code_verifier: verifier,
    }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'chrome-extension://abcdefgh' },
  });
  assert.equal(tokenRes.status, 200);
  assert.equal(tokenRes.headers.get('access-control-allow-origin'), 'chrome-extension://abcdefgh');
  const tokens = await tokenRes.json();
  assert.ok(tokens.access_token.startsWith('mb_at_'));

  const me = await (await call(env, '/api/me', { bearer: tokens.access_token })).json();
  assert.equal(me.user.name, 'kevin');

  const clip = await call(env, '/api/clips', {
    method: 'POST', bearer: tokens.access_token,
    body: { kind: 'clip', title: '文章', url: 'https://example.com/post', quote: '標記區塊', selector: 'main > p' },
  });
  assert.equal(clip.status, 201);

  // CORS preflight
  const pre = await call(env, '/api/clips', {
    method: 'OPTIONS',
    headers: { Origin: 'chrome-extension://abcdefgh', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'chrome-extension://abcdefgh');

  // refresh rotation：舊 refresh 用過即失效
  const refreshed = await (await call(env, '/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  })).json();
  assert.ok(refreshed.access_token);
  const reuse = await call(env, '/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(reuse.status, 400);
  // 舊 access 也被 rotation 作廢
  assert.equal((await call(env, '/api/me', { bearer: tokens.access_token })).status, 401);

  // revoke
  await call(env, '/oauth/revoke', {
    method: 'POST',
    body: new URLSearchParams({ token: refreshed.refresh_token }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  assert.equal((await call(env, '/api/me', { bearer: refreshed.access_token })).status, 401);
});

test('截圖上傳與私人圖片保護', async () => {
  const env = makeEnv();
  const cookie = await signup(env);
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), 'shot.png');
  const up = await call(env, '/api/upload', { method: 'POST', cookie, body: form });
  assert.equal(up.status, 200);
  const { url } = await up.json();

  // 未發佈前只有本人能看
  assert.equal((await call(env, url)).status, 404);
  assert.equal((await call(env, url, { cookie })).status, 200);

  await call(env, '/api/posts', {
    method: 'POST', cookie,
    body: { kind: 'screenshot', title: '頁面', url: 'https://example.com', image: url, visibility: 'private' },
  });
  assert.equal((await call(env, url)).status, 404);

  const form2 = new FormData();
  form2.append('image', new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), 'shot2.png');
  const { url: url2 } = await (await call(env, '/api/upload', { method: 'POST', cookie, body: form2 })).json();
  await call(env, '/api/posts', {
    method: 'POST', cookie,
    body: { kind: 'screenshot', title: '公開頁', url: 'https://example.com/2', image: url2, visibility: 'public' },
  });
  const guestImg = await call(env, url2);
  assert.equal(guestImg.status, 200);
  assert.match(guestImg.headers.get('cache-control'), /public/);
});

test('Google/GitHub OAuth 登入與帳號綁定', async () => {
  const env = makeEnv();
  const cookie = await signup(env, 'kevin@example.com', 'kevin');
  const meBefore = await (await call(env, '/api/me', { cookie })).json();

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return Response.json({ access_token: 'google-token' });
    }
    if (u.includes('openidconnect.googleapis.com')) {
      return Response.json({
        sub: 'g-123', email: 'kevin@example.com', email_verified: true,
        name: 'Kevin', picture: 'https://example.com/a.png',
      });
    }
    if (u.includes('github.com/login/oauth/access_token')) {
      return Response.json({ access_token: 'github-token' });
    }
    if (u.endsWith('api.github.com/user')) {
      return Response.json({ id: 999, login: 'octo', name: 'Octo', email: null, avatar_url: '' });
    }
    if (u.endsWith('api.github.com/user/emails')) {
      return Response.json([{ email: 'octo@example.com', primary: true, verified: true }]);
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  try {
    // Google：已驗證 email 相同 → 綁定既有帳號
    const start = await call(env, '/auth/google');
    assert.equal(start.status, 302);
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const cb = await call(env, `/auth/google/callback?code=abc&state=${state}`);
    assert.equal(cb.status, 302);
    const meAfter = await (await call(env, '/api/me', { cookie: cookieOf(cb) })).json();
    assert.equal(meAfter.user.id, meBefore.user.id);
    assert.deepEqual(meAfter.oauthAccounts.map((a) => a.provider), ['google']);

    // GitHub：新帳號自動建立
    const ghStart = await call(env, '/auth/github');
    const ghState = new URL(ghStart.headers.get('location')).searchParams.get('state');
    const ghCb = await call(env, `/auth/github/callback?code=def&state=${ghState}`);
    assert.equal(ghCb.status, 302);
    const ghMe = await (await call(env, '/api/me', { cookie: cookieOf(ghCb) })).json();
    assert.equal(ghMe.user.name, 'octo');
    assert.equal(ghMe.user.email, 'octo@example.com');

    // state 重放失敗
    const replay = await call(env, `/auth/github/callback?code=def&state=${ghState}`);
    assert.equal(replay.status, 400);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('PWA 與 extension 檔案完整', () => {
  const root = new URL('../', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('public/manifest.json', root), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.share_target.action, '/share');
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
  const sw = readFileSync(new URL('public/sw.js', root), 'utf8');
  assert.match(sw, /api\|auth\|oauth\|img/);
  // shell 版本已 bump，且 app.js/style.css 網路優先，避免部署後新 HTML 配舊 JS
  assert.match(sw, /mybook-shell-v2/);
  assert.match(sw, /'\/app\.js', '\/style\.css', '\/manifest\.json'/);
  const ext = JSON.parse(readFileSync(new URL('extension/manifest.json', root), 'utf8'));
  assert.equal(ext.manifest_version, 3);
  assert.ok(ext.permissions.includes('identity'));
  assert.ok(ext.permissions.includes('sidePanel'));
  for (const file of [
    'extension/background.js', 'extension/sidepanel.html', 'extension/sidepanel.js',
    'extension/picker.js', 'extension/lib.js', 'extension/options.html',
    'public/index.html', 'public/app.js', 'public/style.css',
    'public/icon-192.png', 'public/icon-512.png',
  ]) {
    assert.ok(existsSync(new URL(file, root)), file);
  }
});
