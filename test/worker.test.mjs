// mybook 整合測試：mock D1（node:sqlite）+ KV，直接呼叫 Worker fetch。
// 不需要網路、Cloudflare 帳號或 rucloud；第三方 OAuth 以 mock fetch 代替。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync } from 'node:fs';
import worker from '../src/worker.js';
import { pickTitle, tabTitle, resolveTitle, freshPending, pickCaption, pickAuthor, pickQuote, isUiText, parseEmbedded } from '../extension/title.js';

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

test('用戶等級限制與管理員', async () => {
  const env = makeEnv();
  env.ADMIN_EMAILS = 'admin@example.com';
  const basic = await signup(env, 'basic@example.com', 'basic');
  const admin = await signup(env, 'admin@example.com', 'admin');

  // 基本用戶：超過 1KB 擋下、不能貼圖
  const tooLong = await call(env, '/api/posts', {
    method: 'POST', cookie: basic, body: { text: 'a'.repeat(1025) },
  });
  assert.equal(tooLong.status, 400);
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), 'x.png');
  assert.equal((await call(env, '/api/upload', { method: 'POST', cookie: basic, body: form })).status, 403);

  // 非管理員不能用管理 API
  assert.equal((await call(env, '/api/admin/users', { cookie: basic })).status, 403);

  // 管理員（ADMIN_EMAILS）看用戶、升級、調參數
  const list = await (await call(env, '/api/admin/users', { cookie: admin })).json();
  assert.equal(list.users.length, 2);
  assert.equal(list.settings.basic_max_bytes, 1024);
  const basicId = list.users.find((u) => u.name === 'basic').id;
  await call(env, `/api/admin/users/${basicId}`, {
    method: 'PATCH', cookie: admin, body: { tier: 'premium' },
  });
  const me = await (await call(env, '/api/me', { cookie: basic })).json();
  assert.equal(me.limits.tier, 'premium');
  assert.equal(me.limits.maxBytes, 10240);
  assert.equal(me.limits.canImage, true);
  const ok = await call(env, '/api/posts', {
    method: 'POST', cookie: basic, body: { text: 'a'.repeat(5000) },
  });
  assert.equal(ok.status, 201);

  // 調整基本上限後生效
  await call(env, '/api/admin/settings', {
    method: 'PUT', cookie: admin, body: { basic_max_bytes: 2048 },
  });
  const basic2 = await signup(env, 'basic2@example.com', 'basic2');
  const ok2 = await call(env, '/api/posts', {
    method: 'POST', cookie: basic2, body: { text: 'b'.repeat(1500) },
  });
  assert.equal(ok2.status, 201);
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
  await env.DB.prepare("UPDATE users SET tier = 'premium' WHERE email = 'kevin@example.com'").run();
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

test('私訊 DM：傳送、未讀、列表、已讀、錯誤情況', async () => {
  const env = makeEnv();
  const alice = await signup(env, 'alice@example.com', 'alice');
  const bob = await signup(env, 'bob@example.com', 'bob');

  // 未登入 401
  assert.equal((await call(env, '/api/messages')).status, 401);
  assert.equal((await call(env, '/api/messages/unread')).status, 401);
  assert.equal((await call(env, '/api/messages/bob')).status, 401);
  assert.equal((await call(env, '/api/messages/bob', { method: 'POST', body: { text: 'hi' } })).status, 401);

  // A 傳給 B
  const sent = await call(env, '/api/messages/bob', { method: 'POST', cookie: alice, body: { text: '  你好 Bob  ' } });
  assert.equal(sent.status, 200);
  const { message } = await sent.json();
  assert.equal(message.text, '你好 Bob');
  assert.ok(message.id > 0 && message.createdAt && message.readAt === null);
  await call(env, '/api/messages/bob', { method: 'POST', cookie: alice, body: { text: '第二則' } });

  // B 未讀數；A 沒有未讀
  assert.equal((await (await call(env, '/api/messages/unread', { cookie: bob })).json()).unread, 2);
  assert.equal((await (await call(env, '/api/messages/unread', { cookie: alice })).json()).unread, 0);

  // 對話列表
  const listB = (await (await call(env, '/api/messages', { cookie: bob })).json()).conversations;
  assert.equal(listB.length, 1);
  assert.equal(listB[0].user.name, 'alice');
  assert.equal(listB[0].lastText, '第二則');
  assert.equal(listB[0].unread, 2);
  const listA = (await (await call(env, '/api/messages', { cookie: alice })).json()).conversations;
  assert.equal(listA[0].user.name, 'bob');
  assert.equal(listA[0].unread, 0);

  // B 讀串（時間升冪）後已讀歸零
  const thread = await (await call(env, '/api/messages/alice', { cookie: bob })).json();
  assert.equal(thread.user.name, 'alice');
  assert.deepEqual(thread.messages.map((m) => m.text), ['你好 Bob', '第二則']);
  assert.ok(thread.messages.every((m) => m.readAt));
  assert.equal((await (await call(env, '/api/messages/unread', { cookie: bob })).json()).unread, 0);
  const listB2 = (await (await call(env, '/api/messages', { cookie: bob })).json()).conversations;
  assert.equal(listB2[0].unread, 0);

  // B 回覆，A 未讀 1，串裡三則
  await call(env, '/api/messages/alice', { method: 'POST', cookie: bob, body: { text: '嗨 Alice' } });
  assert.equal((await (await call(env, '/api/messages/unread', { cookie: alice })).json()).unread, 1);
  const threadA = await (await call(env, '/api/messages/bob', { cookie: alice })).json();
  assert.deepEqual(threadA.messages.map((m) => m.text), ['你好 Bob', '第二則', '嗨 Alice']);

  // 傳給自己 400、不存在用戶 404、空訊息與超長 400
  assert.equal((await call(env, '/api/messages/alice', { method: 'POST', cookie: alice, body: { text: 'hi' } })).status, 400);
  assert.equal((await call(env, '/api/messages/alice', { cookie: alice })).status, 400);
  assert.equal((await call(env, '/api/messages/nobody', { method: 'POST', cookie: alice, body: { text: 'hi' } })).status, 404);
  assert.equal((await call(env, '/api/messages/nobody', { cookie: alice })).status, 404);
  assert.equal((await call(env, '/api/messages/bob', { method: 'POST', cookie: alice, body: { text: '   ' } })).status, 400);
  assert.equal((await call(env, '/api/messages/bob', { method: 'POST', cookie: alice, body: { text: 'a'.repeat(2001) } })).status, 400);
  assert.equal((await call(env, '/api/messages/bob', { method: 'POST', cookie: alice, body: { text: 'a'.repeat(2000) } })).status, 200);
});

test('標題 fallback：quote/text/網址解析/站名/自填不動/回填', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('nope', { status: 404 });
  try {
  const env = makeEnv();
  const cookie = await signup(env, 'title@example.com', 'titleuser');
  const post = async (body) => {
    const res = await call(env, '/api/posts', { method: 'POST', cookie, body: { visibility: 'public', ...body } });
    assert.equal(res.status, 201);
    return (await res.json()).post;
  };
  // quote 第一行，去 markdown
  assert.equal((await post({ quote: '## 重點段落 **粗體**\n第二行', url: 'https://example.com/x' })).title,
    '重點段落 粗體');
  // text 第一行，去 hashtag
  assert.equal((await post({ text: '今天讀了這篇 #lean #證明\n心得在下面' })).title, '今天讀了這篇');
  // 各站網址解析
  assert.equal((await post({ url: 'https://x.com/elonmusk/status/123456' })).title, '@elonmusk 的 X 貼文');
  assert.equal((await post({ url: 'https://www.threads.net/@meta/post/CufVgn6n_o2' })).title, '@meta 的 Threads 貼文');
  assert.equal((await post({ url: 'https://www.instagram.com/reel/ABC123/' })).title, 'Instagram Reel');
  assert.equal((await post({ url: 'https://www.instagram.com/p/ABC123/' })).title, 'Instagram 貼文');
  assert.equal((await post({ url: 'https://www.facebook.com/somepage/videos/123456' })).title, 'somepage 的 Facebook 影片');
  assert.equal((await post({ url: 'https://fb.watch/abc123/' })).title, 'Facebook 影片');
  assert.equal((await post({ url: 'https://www.youtube.com/watch?v=abc123' })).title, 'YouTube 影片');
  assert.equal((await post({ url: 'https://blog.example.com/posts/hello-world-guide' })).title,
    'blog.example.com hello world guide');
  assert.equal((await post({ url: 'https://example.com/12345' })).title, 'example.com');
  // 手填標題原樣保留：就算剛好是站名、帶通知數/站名後綴也不換掉
  assert.equal((await post({ title: 'Facebook', url: 'https://www.facebook.com/page2/videos/999' })).title,
    'Facebook');
  assert.equal((await post({ title: '(2) 我看的影片 - YouTube', text: '#ai' })).title,
    '(2) 我看的影片 - YouTube');
  // 自填真標題不動（text 只有 hashtag 也不取代標題）
  assert.equal((await post({ title: '我自己的標題', quote: '區塊文字', url: 'https://x.com/a/status/1' })).title,
    '我自己的標題');
  assert.equal((await post({ title: '手填標題', text: '#ai' })).title, '手填標題');
  // 截 60 字
  const long = await post({ quote: '長'.repeat(100) });
  assert.equal(long.title.length, 60);
  } finally { globalThis.fetch = realFetch; }
});

test('標題回填：舊貼文一次性補標題', async () => {
  const env = makeEnv();
  const cookie = await signup(env, 'old@example.com', 'olduser');
  const res = await call(env, '/api/posts', {
    method: 'POST', cookie,
    body: { visibility: 'public', title: '真標題', url: 'https://x.com/someone/status/42' },
  });
  const id = (await res.json()).id;
  // 模擬舊貼文：標題是站名
  await env.DB.prepare("UPDATE posts SET title = 'X' WHERE id = ?").bind(id).run();
  const feed1 = await (await call(env, '/api/feed')).json();
  assert.equal(feed1.posts.find((p) => p.id === id).title, '@someone 的 X 貼文');
  // 旗標已設，不再重掃
  await env.DB.prepare("UPDATE posts SET title = '' WHERE id = ?").bind(id).run();
  const feed2 = await (await call(env, '/api/feed')).json();
  assert.equal(feed2.posts.find((p) => p.id === id).title, '');
});

test('oEmbed 標題：X/YouTube 成功、失敗 fallback', async () => {
  const env = makeEnv();
  const cookie = await signup(env, 'oe@example.com', 'oeuser');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('publish.twitter.com')) {
      return Response.json({ author_name: 'jack', html: '<blockquote><p>just setting up my twttr</p></blockquote>' });
    }
    if (u.includes('youtube.com/oembed')) {
      return Response.json({ title: '真影片標題', author_name: '某頻道' });
    }
    return new Response('nope', { status: 404 });
  };
  try {
    const post = async (body) => (await (await call(env, '/api/posts', {
      method: 'POST', cookie, body: { visibility: 'public', ...body },
    })).json()).post;
    // 手填標題（就算站名）不打 oEmbed、原樣保留
    assert.equal((await post({ title: 'X', url: 'https://x.com/jack/status/20' })).title, 'X');
    assert.equal((await post({ url: 'https://x.com/jack/status/20' })).title,
      'jack：just setting up my twttr');
    assert.equal((await post({ url: 'https://www.youtube.com/watch?v=abc' })).title, '真影片標題');
    // Threads oEmbed 失敗（404）→ deriveTitle fallback
    assert.equal((await post({ url: 'https://www.threads.net/@meta/post/xyz' })).title,
      '@meta 的 Threads 貼文');
    // 自填標題不打 oEmbed
    assert.equal((await post({ title: '自己的', url: 'https://x.com/jack/status/20' })).title, '自己的');
  } finally { globalThis.fetch = realFetch; }
});

test('extension 標題只抓分頁 title', () => {
  // 一般 title 清理：去通知數、站名後綴
  assert.equal(pickTitle({ title: '(8) 影片名 - YouTube' }), '影片名');
  assert.equal(pickTitle({ title: '(3) 真標題 - Facebook' }), '真標題');
  assert.equal(tabTitle('  一篇文章  '), '一篇文章');
  // 站名 title 視為沒有，留空白給使用者自己填
  assert.equal(pickTitle({ title: 'Facebook' }), '');
  assert.equal(pickTitle({ title: '(1) Instagram' }), '');
  assert.equal(tabTitle(''), '');
  assert.equal(tabTitle(null), '');
  // 不再抓 og/meta/JSON-LD/DOM caption/作者名
  assert.equal(pickTitle({ title: 'Facebook', ogTitle: 'og 標題', ogDescription: 'caption',
    jsonLdName: 'JSON-LD 標題', h1: '頁面大標',
    candidates: ['一段夠長的 DOM caption 文字在這裡喔'] }), '');
  // 送出時標題空白用網址當標題；網址也空維持空
  assert.equal(resolveTitle('', 'https://example.com/a'), 'https://example.com/a');
  assert.equal(resolveTitle('  ', ' https://example.com/a '), 'https://example.com/a');
  assert.equal(resolveTitle('自己的標題', 'https://example.com/a'), '自己的標題');
  assert.equal(resolveTitle('', ''), '');
  // pendingDraft/pendingPick 新鮮度：2 分鐘內才套用，過期/無時間戳/未來時間丟棄
  const now = 1_000_000_000;
  assert.equal(freshPending({ ts: now - 1000 }, now), true);
  assert.equal(freshPending({ ts: now - 3 * 60 * 1000 }, now), false);
  assert.equal(freshPending({ url: 'https://old.example/' }, now), false);
  assert.equal(freshPending(null, now), false);
  assert.equal(freshPending({ ts: now + 1000 }, now), false);
});

test('extension 標題：站名 og + DOM caption（FB/IG reel 實測情境）', () => {
  // og:title 是站名殼、og:description 空，caption 只在 DOM 候選裡
  const info = {
    url: 'https://www.facebook.com/reel/1805042394126194',
    title: 'Facebook', ogTitle: 'Facebook', ogDescription: '',
    candidates: ['讚', '留言', '分享', '1.2萬', '退休倒數964天，雪山白雲下跳起藏族舞 #藏族舞 #雪山'],
  };
  assert.equal(pickTitle(info), ''); // 只抓 title，站名→空白，不抓 DOM caption
  assert.equal(pickCaption(info.candidates, info.url),
    '退休倒數964天，雪山白雲下跳起藏族舞 #藏族舞 #雪山'); // 舊函式保留可用
  assert.equal(pickQuote(info, ''), '退休倒數964天，雪山白雲下跳起藏族舞 #藏族舞 #雪山');
  // IG：caption 比標題長時 quote 填全文
  const ig = {
    url: 'https://www.instagram.com/reel/ABC123/',
    title: 'Instagram', ogTitle: 'Instagram',
    candidates: ['Like', 'Comment', '東邊雪山亮得像白銀，站在山脊喊你的名字 #song #dance 更多文字在這裡'],
  };
  assert.equal(pickTitle(ig), '');
  assert.match(pickCaption(ig.candidates, ig.url), /^東邊雪山亮得像白銀/);
  // UI 字排除
  assert.equal(isUiText('讚'), true);
  assert.equal(isUiText('See more'), true);
  assert.equal(isUiText('3小時'), true);
  assert.equal(pickCaption(['Like', 'Share', '短']), '');
  // 沒 caption 時作者名＋類型
  const authorOnly = {
    url: 'https://www.instagram.com/reel/ABC123/', title: 'Instagram', ogTitle: 'Instagram',
    candidates: ['Like', 'Comment'],
    authorLinks: [
      { text: 'Reels', href: 'https://www.instagram.com/reels/' },
      { text: 'moonlight.ashore', href: 'https://www.instagram.com/moonlight.ashore/' },
    ],
  };
  assert.equal(pickAuthor(authorOnly.authorLinks, authorOnly.url), 'moonlight.ashore');
  assert.equal(pickTitle(authorOnly), ''); // 不再用作者名＋類型當標題
});

test('extension 標題：FB reel script JSON / overlay 短 caption / 作者名', () => {
  const fbUrl = 'https://www.facebook.com/reel/1805042394126194';
  // script JSON message text（含 \\uXXXX 與跳脫引號）
  const scriptTexts = [
    '{"data":{"message":{"text":"\\u96ea\\u5c71\\u4e0b\\u7684\\u85cf\\u65cf\\u821e #藏族舞"},"name":"月光靠岸"}}',
    '{"caption":"她說\\"你好\\" #dance","title":"Facebook"}',
  ];
  const embedded = parseEmbedded(scriptTexts);
  assert.equal(embedded.messages[0], '雪山下的藏族舞 #藏族舞');
  assert.equal(embedded.captions[0], '她說"你好" #dance');
  assert.deepEqual(embedded.titles, []); // 站名 title 被排除
  assert.equal(pickTitle({ url: fbUrl, title: 'Facebook', ogTitle: 'Facebook', scriptTexts }), '');
  // overlay dir=auto 短 caption（FB 門檻降低＋hashtag/中文加分，UI/導覽字排除）
  const overlay = {
    url: fbUrl, title: 'Facebook', ogTitle: 'Facebook',
    candidates: ['Watch', 'Marketplace', '登入', '忘記密碼', '讚', '雪山舞 #藏族舞'],
    ariaLabels: ['Like', 'Comment'],
  };
  assert.equal(pickTitle(overlay), '');
  assert.equal(pickCaption(overlay.candidates, fbUrl), '雪山舞 #藏族舞');
  assert.equal(pickCaption(['短句 #tag'], fbUrl), '短句 #tag');
  assert.equal(pickCaption(['短句 #tag']), ''); // 非 FB 維持 10 字門檻
  // 只有作者名：profile.php 連結與 strong 作者名
  const authorOnly = {
    url: fbUrl, title: 'Facebook', ogTitle: 'Facebook', candidates: ['讚', '分享'],
    authorLinks: [
      { text: 'Watch', href: 'https://www.facebook.com/watch/' },
      { text: '月光靠岸', href: 'https://www.facebook.com/profile.php?id=12345' },
    ],
  };
  assert.equal(pickAuthor(authorOnly.authorLinks, fbUrl), '月光靠岸');
  assert.equal(pickTitle(authorOnly), '');
  // FB 導覽字是 UI 字
  assert.equal(isUiText('Marketplace'), true);
  assert.equal(isUiText('忘記密碼'), true);
});

test('extension 標題：FB feed 長貼文不搶 reel caption（接近度/reel id 加權）', () => {
  const fbUrl = 'https://www.facebook.com/reel/3927644927409678';
  const ownPost = '用 Muse 自己做了一個社群軟體 mybook，可以支援 markdown、tex，'
    + '有支援 OAuth（GitHub+Google 登入），區分私人和公開訊息，可追蹤、可私訊，'
    + '還加上一個 chrome extension，這樣就能隨時把喜歡的網頁、影片存下來。';
  // 頁面有自己剛發的長貼文（feed，離 video 遠）＋overlay 短 caption（near）
  assert.equal(pickCaption([
    { text: ownPost, score: 0 },
    { text: 'Nueva Línea en vivo #musica', score: 360 },
  ], fbUrl), 'Nueva Línea en vivo #musica');
  assert.equal(pickCaption([ownPost, { text: '短 caption #reel', near: true }], fbUrl),
    '短 caption #reel');
  // 同文字 overlay＋feed 各一份，保留高分份，不被去重吃掉
  assert.equal(pickCaption([ownPost, { text: ownPost, score: 0 },
    { text: 'overlay caption 文字', score: 300 }], fbUrl), 'overlay caption 文字');
  // composer/導覽排除標記
  assert.equal(pickCaption([
    { text: ownPost, excluded: true },
    { text: 'reel 的 caption 在這裡', score: 0 },
  ], fbUrl), 'reel 的 caption 在這裡');
  // script message：含 reel id 優先於不含 id 的長貼文 message
  const scriptTexts = [
    JSON.stringify({ message: { text: ownPost } }),
    JSON.stringify({ id: '3927644927409678', message: { text: 'reel 真 caption #dance' } }),
  ];
  const embedded = parseEmbedded(scriptTexts, fbUrl);
  assert.equal(embedded.messages[0], 'reel 真 caption #dance');
  assert.equal(pickTitle({ url: fbUrl, title: 'Facebook', ogTitle: 'Facebook', scriptTexts }), '');
});

test('用戶基本資料 bio：更新/讀取/公開設定/權限/長度上限', async () => {
  const env = makeEnv();
  env.ADMIN_EMAILS = 'boss@example.com';
  const alice = await signup(env, 'alice@example.com', 'alice');
  const bob = await signup(env, 'bob@example.com', 'bob');
  const boss = await signup(env, 'boss@example.com', 'boss');

  // 未登入不能改
  assert.equal((await call(env, '/api/me/bio', {
    method: 'PATCH', body: { bio: 'hi' },
  })).status, 401);

  // 更新自己的 bio（預設公開），回傳更新後內容
  const bio = '# 關於我\n喜歡 **Lean** 與 $e^{i\\pi}+1=0$ #lean #數學';
  const upd = await call(env, '/api/me/bio', { method: 'PATCH', cookie: alice, body: { bio } });
  assert.equal(upd.status, 200);
  const updJson = await upd.json();
  assert.equal(updJson.bio, bio);
  assert.equal(updJson.bioPublic, true);

  // 別人與訪客讀得到公開 bio（/api/u 與 /api/users 別名一致）
  for (const path of ['/api/u/alice', '/api/users/alice']) {
    const guest = await (await call(env, path)).json();
    assert.equal(guest.user.bio, bio);
    const other = await (await call(env, path, { cookie: bob })).json();
    assert.equal(other.user.bio, bio);
    assert.equal(other.isMe, false);
  }
  // /api/me 也回 bio 與公開狀態
  const me = await (await call(env, '/api/me', { cookie: alice })).json();
  assert.equal(me.user.bio, bio);
  assert.equal(me.user.bio_public, 1);

  // 不能改別人的：body 指定他人也只改自己
  await call(env, '/api/me/bio', {
    method: 'PATCH', cookie: bob, body: { bio: 'bob 的資料', name: 'alice', userId: me.user.id },
  });
  assert.equal((await (await call(env, '/api/u/alice')).json()).user.bio, bio);
  assert.equal((await (await call(env, '/api/u/bob')).json()).user.bio, 'bob 的資料');

  // 不公開：別人/訪客讀到空字串不洩漏，自己讀得到且狀態正確
  const priv = await call(env, '/api/me/bio', {
    method: 'PATCH', cookie: alice, body: { bio, bioPublic: false },
  });
  assert.equal((await priv.json()).bioPublic, false);
  assert.equal((await (await call(env, '/api/u/alice')).json()).user.bio, '');
  assert.equal((await (await call(env, '/api/users/alice', { cookie: bob })).json()).user.bio, '');
  const own = await (await call(env, '/api/u/alice', { cookie: alice })).json();
  assert.equal(own.user.bio, bio);
  assert.equal(own.user.bio_public, 0);
  assert.equal(own.isMe, true);
  // 改回公開（PUT 也可、只改公開旗標不動 bio）
  const back = await call(env, '/api/me/bio', { method: 'PUT', cookie: alice, body: { bioPublic: true } });
  assert.equal((await back.json()).bio, bio);
  assert.equal((await (await call(env, '/api/u/alice')).json()).user.bio, bio);

  // 長度上限依等級：basic 1KB 擋下，premium/管理員 10KB 可
  assert.equal((await call(env, '/api/me/bio', {
    method: 'PATCH', cookie: alice, body: { bio: 'a'.repeat(1025) },
  })).status, 400);
  assert.equal((await call(env, '/api/me/bio', {
    method: 'PATCH', cookie: alice, body: { bio: 'a'.repeat(1024) },
  })).status, 200);
  assert.equal((await call(env, '/api/me/bio', {
    method: 'PATCH', cookie: boss, body: { bio: 'b'.repeat(5000) },
  })).status, 200);
  await env.DB.prepare("UPDATE users SET tier = 'premium' WHERE name = 'alice'").run();
  assert.equal((await call(env, '/api/me/bio', {
    method: 'PATCH', cookie: alice, body: { bio: 'c'.repeat(5000) },
  })).status, 200);
  assert.equal((await call(env, '/api/me/bio', {
    method: 'PATCH', cookie: alice, body: { bio: 'c'.repeat(10241) },
  })).status, 400);

  // 清空 bio
  const cleared = await call(env, '/api/me/bio', { method: 'PATCH', cookie: alice, body: { bio: '' } });
  assert.equal((await cleared.json()).bio, '');
  assert.equal((await (await call(env, '/api/u/alice')).json()).user.bio, '');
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
  assert.match(sw, /mybook-shell-v6/);
  assert.match(sw, /katex\.min\.js/); // 完整模式 TeX 離線也要能 render
  const appJs = readFileSync(new URL('public/app.js', root), 'utf8');
  assert.match(appJs, /renderText\(p\.quote\)/); // 區塊文字跟內文一樣走 markdown
  assert.match(appJs, /waitForMd/); // 首次渲染等 vendor 就緒，不退回純文字
  assert.match(sw, /'\/app\.js'.*'\/style\.css'.*'\/manifest\.json'/);
  const ext = JSON.parse(readFileSync(new URL('extension/manifest.json', root), 'utf8'));
  assert.equal(ext.manifest_version, 3);
  assert.ok(ext.permissions.includes('identity'));
  assert.ok(ext.permissions.includes('sidePanel'));
  for (const file of [
    'extension/background.js', 'extension/sidepanel.html', 'extension/sidepanel.js',
    'extension/picker.js', 'extension/lib.js', 'extension/options.html',
    'extension/i18n.js', 'extension/title.js', 'extension/_locales/zh_TW/messages.json',
    'extension/_locales/en/messages.json', 'public/i18n.js',
    'public/index.html', 'public/app.js', 'public/style.css',
    'migrations/0004_messages.sql',
    'public/icon-192.png', 'public/icon-512.png',
  ]) {
    assert.ok(existsSync(new URL(file, root)), file);
  }
});
