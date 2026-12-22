# mybook OAuth 設計

mybook 有兩種 OAuth，方向相反，不要混淆：

## 1. 用第三方帳號登入 mybook（mybook 是 client）

- `GET /auth/google`、`GET /auth/github`：產生 state 存 KV（10 分鐘），跳轉第三方授權頁
- `GET /auth/{provider}/callback`：驗 state → code 換 token → 取得 profile
  - 已綁定過（`oauth_accounts`）→ 直接登入
  - 第三方 email 已驗證且與既有帳號相同 → 綁定既有帳號
  - 否則自動建立帳號（handle 由 email/GitHub login 推導並去重）
- 登入成功發 mybook 自己的 session cookie（HMAC 簽章，30 天）
- 支援 `?next=/oauth/authorize?...` 回跳：extension 授權時若未登入，
  會先導到登入頁，登入（email 或第三方）後自動回到授權頁

需要的 secret（沒設就不顯示按鈕，其餘功能不受影響）：

```
GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET
```

回呼網址（每個部署網域都要在第三方後台登記）：

```
{網域}/auth/google/callback
{網域}/auth/github/callback
```

## 2. mybook 當授權伺服器（extension 是 client）

Chrome extension 不能安全保存 client secret，所以用公開 client +
authorization code + **PKCE S256**（RFC 7636）：

- `GET /.well-known/oauth-authorization-server`：授權伺服器 metadata
- `GET /oauth/authorize`：驗 `client_id=mybook-extension`、redirect_uri 允許清單、
  scope、PKCE；未登入先導去登入，登入後顯示同意頁（CSRF token 存 KV）
- `POST /oauth/authorize`：同意後發一次性 code（KV，5 分鐘，存雜湊）
- `POST /oauth/token`：
  - `grant_type=authorization_code`：驗 code + PKCE verifier，發 access（24h）+ refresh（90d）
  - `grant_type=refresh_token`：**rotation**，舊 refresh 與同 family access 立即作廢
- `POST /oauth/revoke`：撤銷整個 token family
- token 只存 SHA-256 雜湊（`oauth_tokens` 表），資料庫外洩也拿不到可用 token

redirect_uri 允許清單：

- `https://*.chromiumapp.org/*`（Chrome extension 的 `chrome.identity.getRedirectURL()`）
- `http://localhost/*`、`http://127.0.0.1/*`（本機開發）
- 環境變數 `OAUTH_REDIRECT_URIS` 額外登記的完整網址（逗號分隔）

Scope：

| scope | 用途 |
|---|---|
| `profile:read` | `GET /api/me` |
| `posts:write` | 發佈書籤/區塊/截圖、上傳圖片、按讚留言追蹤 |

API 同時接受 session cookie（網頁/PWA）與 `Authorization: Bearer <token>`
（extension）。Bearer 請求有 CORS 支援（只放行 extension origin）；
cookie 寫入要求同源 Origin（防 CSRF）。

## 個人 token（備援）

網頁登入後可建立個人 token（`mb_pat_…`，一年效期，只顯示一次）：

```
POST   /api/tokens        { "name": "my chrome" }  → { id, token }
GET    /api/tokens
DELETE /api/tokens/{id}
```

extension 側邊欄可貼上個人 token，作為 OAuth 流程不可用時的備援。
