# mybook Chrome extension

登入 mybook 後，在任何網頁一鍵：

- 🔖 **分享此頁（書籤）**：標題 + 網址（canonical 優先）+ 描述
- 🎯 **標記區塊**：滑鼠移過高亮，點一下擷取該區塊文字與 CSS selector
- 📋 **文字**：自己複製到剪貼簿，再按「貼上剪貼簿文字」或在面板 ⌘V 貼上
- 📋 **截圖**：自己剪到剪貼簿（Mac ⌘⇧⌃4 框選複製、Windows Win+Shift+S），再按「貼上剪貼簿截圖」或在面板 ⌘V 貼上，extension 負責上傳
- 加上自己的筆記與 #標籤，選公開廣場、追蹤者區或私人區，送出

## 安裝（開發者模式）

1. Chrome 開 `chrome://extensions`，開啟右上角「開發人員模式」
2. 「載入未封裝項目」→ 選這個 `extension/` 資料夾
3. 點工具列 mybook 圖示開啟側邊欄
4. 確認伺服器網址（預設 `https://mybook.rucloud.cc`，
   本機開發改 `http://localhost:8787`，Cloudflare 部署改你的網域）
5. 「用 OAuth 登入 mybook」→ 在授權頁按允許

## 登入方式

OAuth authorization code + PKCE（`chrome.identity.launchWebAuthFlow`），
不需要也不保存 client secret。access token 24 小時、refresh token 90 天自動輪換；
登出會向伺服器撤銷 token。設計細節見 [../doc/oauth.md](../doc/oauth.md)。

OAuth 不可用時，可在 mybook 網頁建立個人 token，貼到側邊欄的「改用個人 token」。

## 快捷方式

| 方式 | 動作 |
|---|---|
| 工具列圖示 | 開啟側邊欄（自動擷取目前頁） |
| ⌘⇧Y（Ctrl+Shift+Y） | 分享目前網頁 |

## 權限說明

- `activeTab` / `scripting`：分享此頁與標記區塊時讀目前分頁
- `clipboardRead`：按鈕讀剪貼簿文字/截圖（也可直接 ⌘V）
- `tabs`：側邊欄顯示目前分頁標題與網址
- `identity`：OAuth 登入流程
- `storage`：保存伺服器設定與 token（本機）
- `contextMenus` / `sidePanel`：右鍵選單與側邊欄
- host permission：只連你的 mybook 伺服器；換自架網域時 Chrome 會再詢問授權

## 結構

```
manifest.json    Manifest V3
background.js    右鍵選單、快捷鍵、草稿交接
sidepanel.html/js/css  側邊欄 UI 與擷取邏輯
picker.js        注入網頁的區塊標記工具
lib.js           OAuth PKCE 登入、token 輪換、API
options.html/js  伺服器設定頁
icons/           圖示
```
