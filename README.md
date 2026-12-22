# mybook
A Social Network and Personal Note Web Site.

社交筆記 + 個人書籤：發筆記、分享網址（書籤）、標記網頁區塊、貼上截圖，
分公開廣場（所有人）、追蹤者區（追蹤我的人）、私人區（只有自己）三區。由 friendbook 複製改寫而來。

**同一份專案，三種跑法：**

| 跑法 | 方式 |
|---|---|
| Cloudflare Workers | `wrangler deploy`（D1 + KV + Workers Assets） |
| rucloud（自架） | `rucloud dev .` 開發、`rucloud deploy` / `rucloud serve` 正式 |
| PWA（手機/桌面） | 瀏覽器開啟網站後「安裝 App / 加入主畫面」，支援離線開啟與系統分享（share target） |

只用 Cloudflare 與 rucloud 都支援的綁定（D1、KV、Assets）與 Web 標準 API，
不改程式碼就能在兩邊部署。前端同時是 PWA：`manifest.json` + `sw.js`，
靜態殼離線快取，`/api`、`/auth`、`/oauth`、`/img` 永遠走網路。

## 功能

- 帳號：email + 密碼、**Google / GitHub OAuth 登入**（設定 client id/secret 後啟用）
- 貼文四種類型：筆記 `note`、書籤 `bookmark`、網頁區塊 `clip`、截圖 `screenshot`
- 三級可見範圍：公開廣場 / 追蹤者區 / 私人區（「排版後」右邊選擇框切換）、貼文可移動、**預設私人**；私人與追蹤者截圖受權限保護
- 動態牆分區顯示（公開廣場：為你推薦/熱門；追蹤者區：追蹤者可見/追蹤中；私人區收藏）、搜尋跟著區走、按讚、留言、追蹤、個人頁
- Markdown 排版、⌘V 貼上截圖、拖放圖片
- **OAuth 授權伺服器**：Chrome extension 以 authorization code + PKCE 登入，
  access/refresh token 輪換與撤銷，見 [doc/oauth.md](doc/oauth.md)
- **Chrome extension**（`extension/`）：側邊欄分享此頁、標記區塊、
  貼上自己複製的剪貼簿文字、貼上自己剪的剪貼簿截圖（extension 不擷取畫面、不需 `<all_urls>`），見 [extension/README.md](extension/README.md)
- PWA：安裝、離線殼、系統分享到 mybook（share target）、捷徑

## 本機開發

rucloud（推薦，跟正式自架環境一致）：

```bash
cp .dev.vars.example .dev.vars   # 設定 AUTH_SECRET
rucloud dev . --d1-init DB=schema.sql
# http://localhost:8787
```

Cloudflare wrangler：

```bash
npm install
cp .dev.vars.example .dev.vars
npx wrangler d1 execute mybook-db --local --file=schema.sql
npx wrangler dev
```

測試（不需要網路與 Cloudflare 帳號）：

```bash
npm test
```

## 部署到 Cloudflare

```bash
npx wrangler d1 create mybook-db          # 把 id 填回 wrangler.jsonc
npx wrangler kv namespace create KV       # 把 id 填回 wrangler.jsonc
npx wrangler d1 execute mybook-db --remote --file=schema.sql
npx wrangler secret put AUTH_SECRET
npx wrangler deploy
```

## 部署到 rucloud

```bash
rucloud check .
rucloud deploy .        # 或在 rucloud.toml 加 [[app]] 後 rucloud serve
rucloud secret put mybook AUTH_SECRET   # 依你的 rucloud 版本指令為準
```

## OAuth 登入設定（Google / GitHub）

在 Google Cloud Console / GitHub Developer settings 建立 OAuth App，
回呼網址填（換成你的網域，Cloudflare 與 rucloud 各自的網域都要加）：

```
https://mybook.rucloud.cc/auth/google/callback
https://mybook.rucloud.cc/auth/github/callback
http://localhost:8787/auth/google/callback
http://localhost:8787/auth/github/callback
```

然後把 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、
`GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET` 設為 secret
（Cloudflare 用 `wrangler secret put`，rucloud 用 `.dev.vars` / `rucloud secret`）。
沒設定時網站照常運作，只是登入頁不顯示該按鈕。詳見 [doc/oauth.md](doc/oauth.md)。

## 結構

```
src/worker.js     Worker：API + OAuth（登入與授權伺服器）+ 圖片
public/           前端 + PWA（manifest.json / sw.js / icons）
schema.sql        D1 表結構（Cloudflare / rucloud 共用）
migrations/       D1 migrations（rucloud 部署時自動套用，Cloudflare 用 wrangler d1 migrations apply）
extension/        Chrome extension（Manifest V3，側邊欄）
doc/oauth.md      OAuth 設計與設定
test/             node --test 整合測試（mock D1/KV）
```
