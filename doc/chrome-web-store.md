# Chrome Web Store 上架資料（mybook extension）

## 基本
- 名稱：mybook — 分享書籤、區塊與截圖
- 類別：Productivity（生產力）
- 語言：中文（繁體）
- 隱私政策 URL：https://mybook.rucloud.cc/privacy.html
- 官網：https://mybook.rucloud.cc

## 簡短說明（132 字內）
登入 mybook 後，一鍵分享目前網址、標記網頁區塊、貼上自己剪的文字與截圖，存成公開、追蹤者或私人貼文。

## 詳細說明
mybook 是社交筆記與書籤服務。這個 extension 讓你在任何網頁一鍵收藏：

- 🔖 分享此頁：標題 + 網址 + 描述，存成書籤
- 🎯 標記區塊：滑鼠移過高亮，點一下擷取該區塊文字與位置
- 📋 貼上剪貼簿文字 / 截圖：自己複製或剪好，再貼上上傳
- 可見範圍三選一：公開廣場（所有人）、追蹤者區（追蹤你的人）、私人區（只有你，預設）
- OAuth 登入（authorization code + PKCE），不保存 client secret
- 伺服器可自架：預設 https://mybook.rucloud.cc，也可改成自己的 mybook 部署

## 單一用途說明（Single purpose）
把目前網頁的書籤、標記區塊、以及使用者貼上的文字與截圖，存到使用者自己的 mybook 帳號。

## 權限理由（Permission justifications）
- activeTab + scripting：使用者操作時讀取目前分頁標題/網址，並注入區塊標記工具；只在使用者觸發時作用於目前分頁。
- tabs：側邊欄在使用者按擷取按鈕時讀取目前分頁的標題與網址填入草稿；側邊欄按鈕點擊不觸發 activeTab 授權，故需要 tabs 權限讀取目前分頁資訊（只讀 active tab，不列舉其他分頁、不監聽瀏覽歷史）。
- sidePanel：側邊欄介面。
- contextMenus：右鍵選單「分享此頁到 mybook」等。
- storage：保存伺服器設定與登入 token（本機）。
- identity：OAuth 登入流程（launchWebAuthFlow）。
- clipboardRead：使用者按「貼上剪貼簿文字/截圖」時讀取剪貼簿內容上傳。
- host_permissions（mybook.rucloud.cc、localhost:8787、127.0.0.1:8787）：連接預設 mybook 伺服器 API；localhost 是給自架使用者在本機跑 mybook 時連接本機伺服器。
- optional_host_permissions（https://*/*、http://*/*）：只在兩種情況向使用者要求單一站台權限——(1) 使用者把伺服器改成自架 mybook（任意網域，無法事先列舉）時要求該伺服器 origin；(2) 標記區塊時 activeTab 授權不足，要求目前站台 origin。程式碼永遠只要求單一 origin，從不要求全部站台。

## 資料使用揭露（Data usage）
- 收集：帳號 email/名稱、使用者主動收藏的網頁內容（標題、網址、區塊文字、截圖）
- 不出售、不廣告、不與第三方分享；只送到使用者設定的 mybook 伺服器
- 隱私政策：https://mybook.rucloud.cc/privacy.html

## 上架前檢查
- [ ] 開發者帳號註冊（一次性 US$5）：https://chrome.google.com/webstore/devconsole
- [ ] 上傳 mybook-extension.zip（版本 0.4.1，manifest 在 zip 根目錄）
- [x] 截圖 2 張 1280×800：`store-assets/screenshot-1-1280x800.png`、`store-assets/screenshot-2-1280x800.png`（側邊欄實際 UI 渲染，草稿為範例內容）
- [x] 小型宣傳圖 440×280：`store-assets/promo-440x280.png`
- [ ] 填寫上方說明、權限理由、資料揭露，送審（通常數天）

## 審核測試說明（Test instructions，貼到 dashboard 的審核欄位）
```
This extension requires a mybook account. Registration is open and free,
no email verification needed:
1. Go to https://mybook.rucloud.cc and sign up with any email,
   a handle (2-20 letters/digits), and a password (6+ chars).
2. Install the extension, click its toolbar icon to open the side panel,
   and log in with the same account (OAuth authorization code + PKCE).
3. On any web page, use the side panel buttons: "分享此頁" (share page),
   "標記區塊" (pick a page block), or paste clipboard text/screenshot.
   Posts default to private; visibility can be changed in the draft.
4. Saved posts appear at https://mybook.rucloud.cc in the chosen zone.
The server field in options defaults to https://mybook.rucloud.cc;
users may point it to a self-hosted mybook instance instead.
```

## Privacy practices 勾選（dashboard 隱私頁）
- 收集的資料類型勾：Personally identifiable information（email、帳號代號）、
  Authentication information（登入 token）、Website content（使用者主動收藏的
  標題/網址/區塊文字/截圖）、Web history（使用者主動分享的網頁網址與標題）
- 三項認證全勾：不出售/不轉讓資料給第三方、不將資料用於與單一用途無關目的、
  不將資料用於判定信用或放貸
- Remote code：選「No, I am not using remote code」（extension 內無 eval、
  不載入遠端 JS，zip 內程式碼即全部）

---

# English listing copy (add en + zh_CN locales in the dashboard)

## Basic
- Name: mybook — Share bookmarks, clips & screenshots
- Category: Productivity
- Languages: Chinese (Traditional), Chinese (Simplified), English
- Privacy policy URL: https://mybook.rucloud.cc/privacy.html
- Homepage: https://mybook.rucloud.cc

## Short description (132 chars max)
Save the current page, pick a page block, or paste clipboard text and screenshots to mybook — public, followers-only, or private.

## Detailed description
mybook is a social notes and bookmarks service. This extension lets you save from any web page in one click:

- 🔖 Share this page: title + URL + description, saved as a bookmark
- 🎯 Pick a block: hover to highlight, click to capture that block's text and position
- 📋 Paste clipboard text / screenshot: copy or snip it yourself, then paste to upload
- Three visibility zones: Public plaza (everyone), Followers (people who follow you), Private (only you; the default)
- OAuth sign-in (authorization code + PKCE); no client secret stored
- Self-hostable server: defaults to https://mybook.rucloud.cc, or point it at your own mybook deployment
- Interface in Traditional Chinese, Simplified Chinese, and English

## Single purpose
Save the current page's bookmark, a picked page block, and user-pasted text and screenshots to the user's own mybook account.

## Permission justifications
- activeTab + scripting: when the user acts, read the current tab's title/URL and inject the block picker; only ever on the current tab, only on user action.
- tabs: the side panel reads the active tab's title and URL into the draft when the user presses a capture button. Side-panel clicks do not grant activeTab, so the tabs permission is needed to read the active tab's info (active tab only; no enumeration of other tabs, no browsing-history monitoring).
- sidePanel: the side panel interface.
- contextMenus: right-click menu items such as "Share this page to mybook".
- storage: store the server setting and sign-in tokens locally.
- identity: OAuth sign-in flow (launchWebAuthFlow).
- clipboardRead: read clipboard text/screenshot when the user presses "Paste clipboard text/screenshot".
- host_permissions (mybook.rucloud.cc, localhost:8787, 127.0.0.1:8787): connect to the default mybook server API; localhost lets self-hosters connect to a locally running mybook.
- optional_host_permissions (https://*/*, http://*/*): a single-site permission is requested only when (1) the user points the extension at a self-hosted mybook on an arbitrary domain that cannot be listed in advance, or (2) activeTab is insufficient for the block picker and the current site's origin is requested. The code only ever requests one origin at a time, never all sites.

## Data usage disclosure
- Collected: account email/name, and web content the user actively saves (title, URL, block text, screenshots)
- Never sold, no ads, not shared with third parties; sent only to the mybook server the user configured
- Privacy policy: https://mybook.rucloud.cc/privacy.html
