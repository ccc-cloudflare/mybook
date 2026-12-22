# mybook Chrome extension

登入 mybook 後，在任何網頁一鍵：

- 🔖 **分享此頁（書籤）**：面板最上方，只抓分頁 title + 網址（title 是站名如 Facebook 就留空白，自己填；送出時標題空白會用網址當標題），旁邊可直接輸入 #標籤（常用標籤 chips 點選加入）
- 🎯 **標記區塊**：滑鼠移過高亮，點一下標記該區塊（帶 CSS selector、標題/網址與該區塊文字；主動標記的文字會填入筆記欄位）
- 📋 **剪貼簿內容**：文字自己複製、截圖自己剪（Mac ⌘⇧⌃4 框選複製、Windows Win+Shift+S）到剪貼簿，再按「貼上剪貼簿內容」或在面板 ⌘V 貼上，自動判斷文字/截圖，extension 負責上傳
- 草稿只有一個「筆記 / 區塊文字」欄位，預設空白、不自動填入（分享此頁不抓 caption；只有自己貼上的剪貼簿文字、或主動標記的區塊文字會進來）；選公開廣場、追蹤者區或私人區（預設私人），送出
- 介面語言：繁體中文 / 简体中文 / English 選擇框；伺服器設定收在 ⚙ 裡，預設收起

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
title.js         標題清理/送出標題的純函式（可單元測試；舊 caption/作者函式保留備用）
i18n.js          三語字典與語言切換
lib.js           OAuth PKCE 登入、token 輪換、API
options.html/js  伺服器設定頁
_locales/        Chrome 商店名稱/說明三語（zh_TW / zh_CN / en）
icons/           圖示
```
