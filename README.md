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
- 貼文不分類型：標題、網址、區塊文字、筆記、圖片有什麼顯示什麼
- 三級可見範圍：公開廣場 / 追蹤者區 / 私人區（「簡潔 ⇄ 完整」右邊選擇框切換）、自己的貼文可用可見範圍選擇框在三區之間移動、**預設私人**；私人與追蹤者截圖受權限保護
- 動態牆分區顯示（公開廣場：為你推薦/熱門；追蹤者區：追蹤者可見/追蹤中；私人區收藏）、按讚、留言、追蹤、個人頁、**私訊**（對話列表、未讀徽章、個人頁「傳私訊」）
- 顯示兩種模式：**簡潔**（每篇單行，點行開詳情）⇄ **完整**（卡片）；YouTube/Vimeo/mp4 與 Facebook/Instagram/Threads/X 貼文網址直接內嵌播放，嵌入下方有「在原站開啟」連結（平台擋嵌入時一鍵跳原站），關閉視窗自動停播
- **標題自動補齊**：標題空白或只是站名時，依序用區塊文字/筆記第一行、網址解析（`@作者 的 X 貼文` 等）補上；X/YouTube 走 oEmbed 拿真標題；extension 分享時只抓分頁 title（站名留空白自己填，送出空白用網址當標題）
- **hashtag + 全文檢索**：內文 `#標籤` 自動索引、可點篩選；各區標籤列預設顯示前 12 個，「更多標籤」展開後可搜尋標籤即時過濾；搜尋框多關鍵字 AND（標題/內文/區塊/網址/標籤），打 `#標籤` 精準篩選，範圍跟著目前的區
- **多國語言**：繁體中文 / 简体中文 / English，網站、管理頁、extension 都有語言選擇框，預設依瀏覽器語言
- **用戶等級與管理員**：基本用戶單則上限 1KB、不能貼圖；高等用戶 10KB、可貼圖。管理員（`ADMIN_EMAILS` 或介面勾選）登入後頂欄有「管理」，可調上限/貼圖權限、切換用戶等級與管理員。發文計數器即時顯示剩餘 bytes，超過顯示 `-xxx`（要刪掉的量）
- **完整模式 Markdown 渲染**：內文與區塊文字（quote）都走同一套——GFM 表格、TeX（KaTeX，`$…$`/`$$…$$`/`\(…\)`/`\[…\]`）、```mermaid 圍欄（函式庫按需載入）；⌘V 貼上截圖、拖放圖片
- 管理員介面是獨立頁面 `/admin.html`（非浮現式視窗），頂欄「管理」連過去
- **OAuth 授權伺服器**：Chrome extension 以 authorization code + PKCE 登入，
  access/refresh token 輪換與撤銷，見 [doc/oauth.md](doc/oauth.md)
- **Chrome extension**（`extension/`）：側邊欄最上方分享此頁＋hashtag 輸入（常用標籤 chips），
  另可標記區塊、貼上剪貼簿內容（自動判斷文字/截圖，extension 不擷取畫面、不需 `<all_urls>`）；
  草稿只有一個「筆記 / 區塊文字」欄位，見 [extension/README.md](extension/README.md)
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

## 管理員設定

把管理員的登入 email 設為 secret `ADMIN_EMAILS`（多個用逗號分隔），
用該 email 登入（Google/GitHub/email 都算）即為管理員，
也能在「管理」介面把其他用戶設為管理員或升級為高等用戶。

## 結構

```
src/worker.js     Worker：API + OAuth（登入與授權伺服器）+ 圖片
public/           前端 + PWA（manifest.json / sw.js / icons）
schema.sql        D1 表結構（Cloudflare / rucloud 共用）
migrations/       D1 migrations（rucloud 部署時自動套用，Cloudflare 用 wrangler d1 migrations apply）
extension/        Chrome extension（Manifest V3，側邊欄）
doc/oauth.md      OAuth 設計與設定
doc/chrome-web-store.md  Chrome Web Store 上架文案與審核材料
store-assets/     商店截圖與宣傳圖
test/             node --test 整合測試（mock D1/KV）
```
