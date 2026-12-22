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
- tabs：側邊欄顯示目前分頁標題與網址。
- sidePanel：側邊欄介面。
- contextMenus：右鍵選單「分享此頁到 mybook」等。
- storage：保存伺服器設定與登入 token（本機）。
- identity：OAuth 登入流程（launchWebAuthFlow）。
- clipboardRead：使用者按「貼上剪貼簿文字/截圖」時讀取剪貼簿內容上傳。
- host_permissions（mybook.rucloud.cc、localhost:8787）：連接 mybook 伺服器 API。
- optional_host_permissions（https://*/*、http://*/*）：使用者改用自架 mybook 伺服器、或標記區塊需要站台授權時，才向使用者要求該站台權限。

## 資料使用揭露（Data usage）
- 收集：帳號 email/名稱、使用者主動收藏的網頁內容（標題、網址、區塊文字、截圖）
- 不出售、不廣告、不與第三方分享；只送到使用者設定的 mybook 伺服器
- 隱私政策：https://mybook.rucloud.cc/privacy.html

## 上架前檢查
- [ ] 開發者帳號註冊（一次性 US$5）：https://chrome.google.com/webstore/devconsole
- [ ] 上傳 mybook-extension.zip（版本 0.3.3，manifest 在 zip 根目錄）
- [x] 截圖 2 張 1280×800：`store-assets/screenshot-1-1280x800.png`、`store-assets/screenshot-2-1280x800.png`（側邊欄實際 UI 渲染，草稿為範例內容）
- [x] 小型宣傳圖 440×280：`store-assets/promo-440x280.png`
- [ ] 填寫上方說明、權限理由、資料揭露，送審（通常數天）
