// mybook extension i18n：字典以中文原文為 key；t('中文 {n}', {n}) 插值
// 語言存 chrome.storage.local 'lang'，預設依 chrome.i18n.getUILanguage()
const EN = {
  '未登入': 'Not signed in',
  '伺服器': 'Server',
  '儲存': 'Save',
  '用 OAuth 登入 mybook': 'Sign in to mybook with OAuth',
  '登出': 'Log out',
  '改用個人 token': 'Use a personal token instead',
  '在 mybook 網頁登入後建立個人 token，貼在這裡（OAuth 之外的備援）。': 'Create a personal token after signing in on the mybook website and paste it here (fallback besides OAuth).',
  '使用': 'Use',
  '擷取目前網頁': 'Capture this page',
  '🔖 分享此頁（書籤）': '🔖 Share this page (bookmark)',
  '🔖 分享此頁': '🔖 Share this page',
  '📋 貼上剪貼簿文字': '📋 Paste clipboard text',
  '🎯 標記區塊': '🎯 Mark a block',
  '📋 貼上剪貼簿截圖': '📋 Paste clipboard screenshot',
  '📋 貼上剪貼簿內容': '📋 Paste clipboard content',
  '筆記 / 區塊文字': 'Note / clipped text',
  '想說的話，或貼上標記的區塊文字，#標籤 也可以': 'Say something, or paste marked block text; #tags work too',
  '筆記 / 區塊文字：想說的話，或貼上標記的區塊文字，#標籤 也可以': 'Note / clipped text: say something, or paste marked block text; #tags work too',
  '剪貼簿截圖已貼上（同時有文字，已優先貼上截圖），確認後送出。': 'Clipboard screenshot pasted (text was also present; screenshot took priority) — review and send.',
  '剪貼簿裡沒有文字或圖片。先複製文字，或剪好截圖（Mac ⌘⇧⌃4，Windows：Win+Shift+S）後再貼上。': 'No text or image in the clipboard. Copy some text, or clip a screenshot (⌘⇧⌃4 on Mac, Win+Shift+S on Windows), then paste.',
  '讀不到剪貼簿。請先複製文字或剪好截圖，再在面板按 ⌘V / Ctrl+V 貼上。': 'Cannot read the clipboard. Copy text or clip a screenshot first, then paste with ⌘V / Ctrl+V in this panel.',
  '截圖自己剪：Mac 按 ⌘⇧⌃4 框選複製（Windows：Win+Shift+S），再按上面按鈕或在面板 ⌘V 貼上。': 'Clip screenshots yourself: ⌘⇧⌃4 on Mac (Win+Shift+S on Windows), then use the button above or paste with ⌘V in this panel.',
  '草稿': 'Draft',
  '可見範圍': 'Visibility',
  '🔒 私人區（只有我）': '🔒 Private (only me)',
  '👥 追蹤者區（追蹤我的人）': '👥 Followers (people who follow me)',
  '🌐 公開廣場（所有人）': '🌐 Public square (everyone)',
  '標題': 'Title',
  '標題（可自行填寫）': 'Title (fill in your own)',
  '來源網頁標題': 'Source page title',
  '網址': 'URL',
  '區塊文字': 'Clipped text',
  '標記的區塊內容': 'Marked block content',
  '我的筆記': 'My note',
  '想說的話，#標籤 也可以': 'Say something; #tags work too',
  '截圖預覽': 'Screenshot preview',
  '移除截圖': 'Remove screenshot',
  '送出到 mybook': 'Send to mybook',
  '開啟 mybook': 'Open mybook',
  '設定': 'Settings',
  '#標籤，Enter 加入': '#tag, press Enter to add',
  '常用標籤：': 'Frequent tags:',
  '移除標籤': 'Remove tag',
  'mybook extension 設定': 'mybook extension settings',
  'mybook 伺服器': 'mybook server',
  '可以是 Cloudflare 上的網域、rucloud 自架網域，或本機開發的 http://localhost:8787。': 'A Cloudflare domain, a self-hosted rucloud domain, or http://localhost:8787 for local development.',
  '使用方式': 'How to use',
  '點工具列的 mybook 圖示開啟側邊欄，用 OAuth 登入。': 'Click the mybook toolbar icon to open the side panel and sign in with OAuth.',
  '分享此頁、標記區塊；文字與截圖自己複製/剪到剪貼簿再貼上（截圖 Mac ⌘⇧⌃4）。': 'Share this page or mark a block; copy/clip text and screenshots to the clipboard yourself, then paste (screenshot: ⌘⇧⌃4 on Mac).',
  '加上筆記，選公開廣場、追蹤者區或私人區，送出。': 'Add a note, choose public square, followers zone or private zone, and send.',
  '右鍵選單與快捷鍵（⌘⇧Y 分享）也可以用。': 'The context menu and shortcut (⌘⇧Y to share) also work.',
  // 動態訊息
  '找不到目前分頁': 'Current tab not found',
  '已擷取目前網頁，確認後送出。': 'Page captured — review and send.',
  '讀不到剪貼簿。請先複製文字，再貼到草稿的「區塊文字」欄位。': 'Cannot read the clipboard. Copy some text first, then paste it into the draft\u2019s clipped-text field.',
  '剪貼簿裡沒有文字。先在網頁上複製一段文字再貼上。': 'No text in the clipboard. Copy some text on the page first.',
  '剪貼簿文字已貼上，確認後送出。': 'Clipboard text pasted — review and send.',
  '回到網頁，點一下要標記的區塊。': 'Go back to the page and click the block to mark.',
  '讀不到剪貼簿。請先剪好截圖，再在面板按 ⌘V / Ctrl+V 貼上。': 'Cannot read the clipboard. Clip a screenshot first, then paste with ⌘V / Ctrl+V in this panel.',
  '剪貼簿截圖已貼上，確認後送出。': 'Clipboard screenshot pasted — review and send.',
  '剪貼簿裡沒有圖片。Mac 按 ⌘⇧⌃4 框選複製（Windows：Win+Shift+S）後再貼上。': 'No image in the clipboard. Clip one first (⌘⇧⌃4 on Mac, Win+Shift+S on Windows), then paste.',
  '登入失效：{msg}': 'Session expired: {msg}',
  '伺服器已設定：{server}': 'Server set: {server}',
  '開啟 mybook 授權頁…': 'Opening the mybook authorization page…',
  '登入成功。': 'Signed in.',
  '已登出。': 'Signed out.',
  '個人 token 已儲存。': 'Personal token saved.',
  '截圖已貼上，確認後送出。': 'Screenshot pasted — review and send.',
  '送出中…': 'Sending…',
  '已發佈': 'Posted',
  '連結': 'link',
  '區塊已標記，確認後送出。': 'Block marked — review and send.',
  '已儲存：{server}': 'Saved: {server}',
  '已儲存，但未授權存取該網域，登入時會再詢問。': 'Saved, but access to that domain was not granted; you will be asked again at sign-in.',
  '分享此頁到 mybook': 'Share this page to mybook',
  '把這個連結存到 mybook': 'Save this link to mybook',
  '伺服器網址格式不對': 'Invalid server URL',
  '授權被拒絕': 'Authorization denied',
  'OAuth state 不符': 'OAuth state mismatch',
  '沒有收到授權碼': 'No authorization code received',
  'OAuth token 交換失敗（HTTP {status}）': 'OAuth token exchange failed (HTTP {status})',
  '尚未登入 mybook': 'Not signed in to mybook',
  '登入已過期，請重新登入': 'Session expired, please sign in again',
};
const ZH_CN = {
  '未登入': '未登录',
  '伺服器': '服务器',
  '儲存': '保存',
  '用 OAuth 登入 mybook': '用 OAuth 登录 mybook',
  '登出': '退出登录',
  '改用個人 token': '改用个人 token',
  '在 mybook 網頁登入後建立個人 token，貼在這裡（OAuth 之外的備援）。': '在 mybook 网页登录后创建个人 token，贴在这里（OAuth 之外的备用）。',
  '使用': '使用',
  '擷取目前網頁': '截取目前网页',
  '🔖 分享此頁（書籤）': '🔖 分享此页（书签）',
  '🔖 分享此頁': '🔖 分享此页',
  '📋 貼上剪貼簿文字': '📋 粘贴剪贴板文本',
  '🎯 標記區塊': '🎯 标记区块',
  '📋 貼上剪貼簿截圖': '📋 粘贴剪贴板截屏',
  '📋 貼上剪貼簿內容': '📋 粘贴剪贴板内容',
  '筆記 / 區塊文字': '笔记 / 区块文本',
  '想說的話，或貼上標記的區塊文字，#標籤 也可以': '想说的话，或粘贴标记的区块文本，#标签 也可以',
  '筆記 / 區塊文字：想說的話，或貼上標記的區塊文字，#標籤 也可以': '笔记 / 区块文本：想说的话，或粘贴标记的区块文本，#标签 也可以',
  '剪貼簿截圖已貼上（同時有文字，已優先貼上截圖），確認後送出。': '剪贴板截屏已粘贴（同时有文本，已优先粘贴截屏），确认后送出。',
  '剪貼簿裡沒有文字或圖片。先複製文字，或剪好截圖（Mac ⌘⇧⌃4，Windows：Win+Shift+S）後再貼上。': '剪贴板里没有文本或图片。先复制文本，或剪好截屏（Mac ⌘⇧⌃4，Windows：Win+Shift+S）后再粘贴。',
  '讀不到剪貼簿。請先複製文字或剪好截圖，再在面板按 ⌘V / Ctrl+V 貼上。': '读不到剪贴板。请先复制文本或剪好截屏，再在面板按 ⌘V / Ctrl+V 粘贴。',
  '截圖自己剪：Mac 按 ⌘⇧⌃4 框選複製（Windows：Win+Shift+S），再按上面按鈕或在面板 ⌘V 貼上。': '截屏自己剪：Mac 按 ⌘⇧⌃4 框选复制（Windows：Win+Shift+S），再按上面按钮或在面板 ⌘V 粘贴。',
  '草稿': '草稿',
  '可見範圍': '可见范围',
  '🔒 私人區（只有我）': '🔒 私人区（只有我）',
  '👥 追蹤者區（追蹤我的人）': '👥 追踪者区（追踪我的人）',
  '🌐 公開廣場（所有人）': '🌐 公开广场（所有人）',
  '標題': '标题',
  '標題（可自行填寫）': '标题（可自行填写）',
  '來源網頁標題': '来源网页标题',
  '網址': '网址',
  '區塊文字': '区块文本',
  '標記的區塊內容': '标记的区块内容',
  '我的筆記': '我的笔记',
  '想說的話，#標籤 也可以': '想说的话，#标签 也可以',
  '截圖預覽': '截屏预览',
  '移除截圖': '移除截屏',
  '送出到 mybook': '送出到 mybook',
  '開啟 mybook': '打开 mybook',
  '設定': '设置',
  '#標籤，Enter 加入': '#标签，Enter 加入',
  '常用標籤：': '常用标签：',
  '移除標籤': '移除标签',
  'mybook extension 設定': 'mybook extension 设置',
  'mybook 伺服器': 'mybook 服务器',
  '可以是 Cloudflare 上的網域、rucloud 自架網域，或本機開發的 http://localhost:8787。': '可以是 Cloudflare 上的域名、rucloud 自架域名，或本机开发的 http://localhost:8787。',
  '使用方式': '使用方式',
  '點工具列的 mybook 圖示開啟側邊欄，用 OAuth 登入。': '点工具栏的 mybook 图标打开侧边栏，用 OAuth 登录。',
  '分享此頁、標記區塊；文字與截圖自己複製/剪到剪貼簿再貼上（截圖 Mac ⌘⇧⌃4）。': '分享此页、标记区块；文本与截屏自己复制/剪到剪贴板再粘贴（截屏 Mac ⌘⇧⌃4）。',
  '加上筆記，選公開廣場、追蹤者區或私人區，送出。': '加上笔记，选公开广场、追踪者区或私人区，送出。',
  '右鍵選單與快捷鍵（⌘⇧Y 分享）也可以用。': '右键菜单与快捷键（⌘⇧Y 分享）也可以用。',
  '找不到目前分頁': '找不到目前分页',
  '已擷取目前網頁，確認後送出。': '已截取目前网页，确认后送出。',
  '讀不到剪貼簿。請先複製文字，再貼到草稿的「區塊文字」欄位。': '读不到剪贴板。请先复制文本，再贴到草稿的「区块文本」字段。',
  '剪貼簿裡沒有文字。先在網頁上複製一段文字再貼上。': '剪贴板里没有文本。先在网页上复制一段文本再粘贴。',
  '剪貼簿文字已貼上，確認後送出。': '剪贴板文本已粘贴，确认后送出。',
  '回到網頁，點一下要標記的區塊。': '回到网页，点一下要标记的区块。',
  '讀不到剪貼簿。請先剪好截圖，再在面板按 ⌘V / Ctrl+V 貼上。': '读不到剪贴板。请先剪好截屏，再在面板按 ⌘V / Ctrl+V 粘贴。',
  '剪貼簿截圖已貼上，確認後送出。': '剪贴板截屏已粘贴，确认后送出。',
  '剪貼簿裡沒有圖片。Mac 按 ⌘⇧⌃4 框選複製（Windows：Win+Shift+S）後再貼上。': '剪贴板里没有图片。Mac 按 ⌘⇧⌃4 框选复制（Windows：Win+Shift+S）后再粘贴。',
  '登入失效：{msg}': '登录失效：{msg}',
  '伺服器已設定：{server}': '服务器已设置：{server}',
  '開啟 mybook 授權頁…': '打开 mybook 授权页…',
  '登入成功。': '登录成功。',
  '已登出。': '已退出登录。',
  '個人 token 已儲存。': '个人 token 已保存。',
  '截圖已貼上，確認後送出。': '截屏已粘贴，确认后送出。',
  '送出中…': '送出中…',
  '已發佈': '已发布',
  '連結': '链接',
  '區塊已標記，確認後送出。': '区块已标记，确认后送出。',
  '已儲存：{server}': '已保存：{server}',
  '已儲存，但未授權存取該網域，登入時會再詢問。': '已保存，但未授权访问该域名，登录时会再询问。',
  '分享此頁到 mybook': '分享此页到 mybook',
  '把這個連結存到 mybook': '把这个链接存到 mybook',
  '伺服器網址格式不對': '服务器网址格式不对',
  '授權被拒絕': '授权被拒绝',
  'OAuth state 不符': 'OAuth state 不符',
  '沒有收到授權碼': '没有收到授权码',
  'OAuth token 交換失敗（HTTP {status}）': 'OAuth token 交换失败（HTTP {status}）',
  '尚未登入 mybook': '尚未登录 mybook',
  '登入已過期，請重新登入': '登录已过期，请重新登录',
};

const uiLang = (chrome.i18n?.getUILanguage() || '').toLowerCase();
let lang = /^zh-(cn|sg|hans)/.test(uiLang) ? 'zh-CN' : uiLang.startsWith('zh') ? 'zh-TW' : 'en';
export const getLang = () => lang;

export function t(zh, vars) {
  let s = lang === 'en' ? (EN[zh] || zh) : lang === 'zh-CN' ? (ZH_CN[zh] || zh) : zh;
  if (vars) {
    for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
  }
  return s;
}

// 從 chrome.storage.local 讀語言設定（有存才覆蓋預設）
export async function initI18n() {
  try {
    const saved = await chrome.storage.local.get('lang');
    if (saved.lang === 'zh') lang = 'zh-TW';
    else if (['zh-TW', 'zh-CN', 'en'].includes(saved.lang)) lang = saved.lang;
  } catch { /* 用預設 */ }
  return lang;
}

export function applyI18n() {
  document.documentElement.lang = lang === 'en' ? 'en' : lang === 'zh-CN' ? 'zh-Hans' : 'zh-Hant';
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => {
    el.placeholder = t(el.dataset.i18nPh);
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
  });
  document.querySelectorAll('[data-i18n-alt]').forEach((el) => {
    el.alt = t(el.dataset.i18nAlt);
  });
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nAria));
  });
  document.querySelectorAll('.lang-select').forEach((sel) => {
    sel.value = lang;
    sel.onchange = async () => {
      await chrome.storage.local.set({ lang: sel.value });
      location.reload();
    };
  });
}
