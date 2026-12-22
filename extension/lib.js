// mybook extension 共用邏輯：伺服器設定、OAuth（PKCE）登入、API 呼叫
import { t } from './i18n.js';
export const DEFAULT_SERVER = 'https://mybook.rucloud.cc';
const CLIENT_ID = 'mybook-extension';
const SCOPES = 'profile:read posts:write';

export async function getSettings() {
  const saved = await chrome.storage.local.get(['server', 'auth']);
  return { server: saved.server || DEFAULT_SERVER, auth: saved.auth || null };
}
export async function setServer(server) {
  const clean = String(server || '').trim().replace(/\/$/, '');
  if (!/^https?:\/\/[^/]+/.test(clean)) throw new Error(t('伺服器網址格式不對'));
  await chrome.storage.local.set({ server: clean });
  return clean;
}
// 自架網域需要使用者授權 host permission 才能 fetch
export async function ensureHostPermission(server) {
  const origin = new URL(server).origin + '/*';
  if (await chrome.permissions.contains({ origins: [origin] })) return true;
  return chrome.permissions.request({ origins: [origin] });
}

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function login() {
  const { server } = await getSettings();
  await ensureHostPermission(server);
  const verifier = randomToken(48);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = randomToken(16);
  const redirectUri = chrome.identity.getRedirectURL('oauth');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    scope: SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  const resultUrl = await chrome.identity.launchWebAuthFlow({
    url: `${server}/oauth/authorize?${params}`,
    interactive: true,
  });
  const result = new URL(resultUrl);
  if (result.searchParams.get('error')) throw new Error(t('授權被拒絕'));
  if (result.searchParams.get('state') !== state) throw new Error(t('OAuth state 不符'));
  const code = result.searchParams.get('code');
  if (!code) throw new Error(t('沒有收到授權碼'));
  const tokens = await tokenRequest(server, {
    grant_type: 'authorization_code',
    code,
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  await saveTokens(server, tokens);
  return tokens;
}

async function tokenRequest(server, body) {
  const r = await fetch(`${server}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || t('OAuth token 交換失敗（HTTP {status}）', { status: r.status }));
  return data;
}
async function saveTokens(server, tokens) {
  const auth = {
    server,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || '',
    expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000,
  };
  await chrome.storage.local.set({ auth });
  return auth;
}
export async function logout() {
  const { server, auth } = await getSettings();
  if (auth?.refreshToken || auth?.accessToken) {
    await fetch(`${server}/oauth/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: auth.refreshToken || auth.accessToken }),
    }).catch(() => {});
  }
  await chrome.storage.local.remove('auth');
}
export async function setPersonalToken(token) {
  const { server } = await getSettings();
  await chrome.storage.local.set({
    auth: { server, accessToken: token.trim(), refreshToken: '', expiresAt: Date.now() + 365 * 86400_000 },
  });
}

async function refreshIfNeeded(force = false) {
  const { server, auth } = await getSettings();
  if (!auth?.accessToken) throw new Error(t('尚未登入 mybook'));
  if (!force && auth.expiresAt > Date.now() + 60_000) return auth;
  if (!auth.refreshToken) {
    if (auth.expiresAt > Date.now()) return auth;
    throw new Error(t('登入已過期，請重新登入'));
  }
  const tokens = await tokenRequest(server, {
    grant_type: 'refresh_token',
    refresh_token: auth.refreshToken,
    client_id: CLIENT_ID,
  });
  return saveTokens(server, tokens);
}

export async function apiFetch(path, opts = {}, retry = true) {
  const { server } = await getSettings();
  const auth = await refreshIfNeeded(false);
  const headers = { ...(opts.headers || {}), Authorization: `Bearer ${auth.accessToken}` };
  if (opts.body && !(opts.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${server}${path}`, { ...opts, headers });
  if (r.status === 401 && retry) {
    await refreshIfNeeded(true);
    return apiFetch(path, opts, false);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}
export const getMe = () => apiFetch('/api/me');

export async function uploadImageBlob(blob) {
  const form = new FormData();
  form.append('image', blob, `screenshot-${Date.now()}.png`);
  const { url } = await apiFetch('/api/upload', { method: 'POST', body: form });
  return url;
}
export const createClip = (payload) => apiFetch('/api/clips', {
  method: 'POST',
  body: JSON.stringify(payload),
});

export function dataUrlToBlob(dataUrl) {
  const [head, base64] = dataUrl.split(',');
  const type = (head.match(/data:([^;]+)/) || [])[1] || 'image/png';
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type });
}
