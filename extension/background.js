// mybook extension 背景：右鍵選單、快捷鍵、開啟側邊欄並交接草稿
const MENUS = [
  { id: 'mybook-share-page', title: '分享此頁到 mybook', contexts: ['page'] },
  { id: 'mybook-share-link', title: '把這個連結存到 mybook', contexts: ['link'] },
];

chrome.runtime.onInstalled.addListener(() => {
  for (const menu of MENUS) chrome.contextMenus.create(menu);
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

async function openPanelWithDraft(tab, draft) {
  await chrome.storage.session.set({ pendingDraft: draft });
  if (tab?.windowId != null) {
    await chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  }
  // 側邊欄若已開啟，用訊息即時通知；未開啟則靠 pendingDraft
  chrome.runtime.sendMessage({ type: 'mybook:pending-draft', draft }).catch(() => {});
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab) return;
  const base = { title: tab.title || '', url: info.pageUrl || tab.url || '' };
  if (info.menuItemId === 'mybook-share-page') {
    await openPanelWithDraft(tab, { action: 'share-page', ...base, kind: 'bookmark' });
  } else if (info.menuItemId === 'mybook-share-link') {
    await openPanelWithDraft(tab, { kind: 'bookmark', title: '', url: info.linkUrl || '' });
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  const base = { title: tab.title || '', url: tab.url || '' };
  if (command === 'share-page') {
    await openPanelWithDraft(tab, { action: 'share-page', ...base, kind: 'bookmark' });
  }
});

// 區塊標記的結果：先存起來，側邊欄開著會直接收到訊息
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'mybook:block-picked') {
    chrome.storage.session.set({ pendingPick: message }).catch(() => {});
  }
});
