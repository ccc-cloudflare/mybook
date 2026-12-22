import {
  getSettings, setServer, ensureHostPermission, login, logout,
  setPersonalToken, getMe, uploadImageBlob, createClip, dataUrlToBlob,
} from './lib.js';

const $ = (id) => document.getElementById(id);
let shotDataUrl = '';
let selector = '';

function setStatus(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind;
}
async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('找不到目前分頁');
  return tab;
}
function fillDraft(draft = {}) {
  if (draft.visibility) $('visibility').value = draft.visibility;
  if (draft.title != null) $('title').value = draft.title;
  if (draft.url != null) $('url').value = draft.url;
  if (draft.quote != null) $('quote').value = draft.quote;
  if (draft.text != null) $('note').value = draft.text;
  selector = 'selector' in draft ? (draft.selector || '') : selector;
  if (draft.imageDataUrl) setShot(draft.imageDataUrl);
}
function setShot(dataUrl) {
  shotDataUrl = dataUrl || '';
  $('shot-wrap').hidden = !shotDataUrl;
  if (shotDataUrl) $('shot').src = shotDataUrl;
}

// 從目前分頁讀標題/網址（activeTab 授權範圍內）
async function pageInfo(tab) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({
        title: document.title,
        url: location.href,
        canonical: document.querySelector('link[rel="canonical"]')?.href || '',
        description: document.querySelector('meta[name="description"]')?.content || '',
        selection: String(window.getSelection() || '').trim(),
      }),
    });
    return result;
  } catch {
    return { title: tab.title || '', url: tab.url || '', canonical: '', description: '', selection: '' };
  }
}

async function capturePage() {
  const tab = await currentTab();
  const info = await pageInfo(tab);
  fillDraft({ title: info.title, url: info.canonical || info.url, quote: '', selector: '' });
  if (info.description && !$('note').value) $('note').value = info.description;
  setStatus('已擷取目前網頁，確認後送出。', 'ok');
}
// 文字也由使用者自己複製到剪貼簿，extension 只負責貼上上傳
async function pasteClipboardText() {
  let text = '';
  try {
    text = (await navigator.clipboard.readText()).trim();
  } catch {
    throw new Error('讀不到剪貼簿。請先複製文字，再貼到草稿的「區塊文字」欄位。');
  }
  if (!text) throw new Error('剪貼簿裡沒有文字。先在網頁上複製一段文字再貼上。');
  const tab = await currentTab().catch(() => null);
  fillDraft({
    quote: text.slice(0, 5000), selector: '',
    title: tab?.title || $('title').value, url: tab?.url || $('url').value,
  });
  setStatus('剪貼簿文字已貼上，確認後送出。', 'ok');
}
// activeTab 授權不足時（例如切換分頁後才擷取），向使用者要求該站台權限再重試
async function withTabAccess(tab, fn) {
  try {
    return await fn();
  } catch (e) {
    let origin;
    try { origin = new URL(tab.url).origin + '/*'; } catch { throw e; }
    const granted = await chrome.permissions.request({ origins: [origin] }).catch(() => false);
    if (!granted) throw e;
    return fn();
  }
}
async function startPicker(mode) {
  const tab = await currentTab();
  await withTabAccess(tab, async () => {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['picker.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'mybook:pick-block' });
  });
  setStatus('回到網頁，點一下要標記的區塊。');
}
// 截圖由使用者自己剪到剪貼簿（Mac ⌘⇧⌃4 / Windows Win+Shift+S），extension 只負責上傳
async function pasteClipboardImage() {
  let items;
  try {
    items = await navigator.clipboard.read();
  } catch {
    throw new Error('讀不到剪貼簿。請先剪好截圖，再在面板按 ⌘V / Ctrl+V 貼上。');
  }
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith('image/'));
    if (!type) continue;
    const blob = await item.getType(type);
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const tab = await currentTab().catch(() => null);
    fillDraft({
      imageDataUrl: dataUrl, selector: '',
      title: tab?.title || $('title').value, url: tab?.url || $('url').value,
    });
    setStatus('剪貼簿截圖已貼上，確認後送出。', 'ok');
    return;
  }
  throw new Error('剪貼簿裡沒有圖片。Mac 按 ⌘⇧⌃4 框選複製（Windows：Win+Shift+S）後再貼上。');
}

async function refreshWho() {
  const { server, auth } = await getSettings();
  $('server').value = server;
  $('open-mybook').href = server;
  if (!auth?.accessToken) {
    $('who').textContent = '未登入';
    $('login').hidden = false;
    $('logout').hidden = true;
    return;
  }
  try {
    const { user } = await getMe();
    $('who').textContent = `@${user.name}`;
    $('login').hidden = true;
    $('logout').hidden = false;
  } catch (e) {
    $('who').textContent = `登入失效：${e.message}`;
    $('login').hidden = false;
    $('logout').hidden = true;
  }
}

async function handleDraft(draft) {
  if (!draft) return;
  fillDraft(draft);
  try {
    if (draft.action === 'share-page') await capturePage();
  } catch (e) {
    setStatus(e.message, 'err');
  }
}

$('server-save').addEventListener('click', async () => {
  try {
    const server = await setServer($('server').value);
    await ensureHostPermission(server);
    setStatus(`伺服器已設定：${server}`, 'ok');
    refreshWho();
  } catch (e) { setStatus(e.message, 'err'); }
});
$('login').addEventListener('click', async () => {
  try {
    setStatus('開啟 mybook 授權頁…');
    await login();
    setStatus('登入成功。', 'ok');
    refreshWho();
  } catch (e) { setStatus(e.message, 'err'); }
});
$('logout').addEventListener('click', async () => {
  await logout();
  setStatus('已登出。');
  refreshWho();
});
$('pat-save').addEventListener('click', async () => {
  if (!$('pat').value.trim()) return;
  await setPersonalToken($('pat').value);
  $('pat').value = '';
  setStatus('個人 token 已儲存。', 'ok');
  refreshWho();
});

$('cap-page').addEventListener('click', () => capturePage().catch((e) => setStatus(e.message, 'err')));
$('cap-clip-text').addEventListener('click', () => pasteClipboardText().catch((e) => setStatus(e.message, 'err')));
$('cap-block').addEventListener('click', () => startPicker('block').catch((e) => setStatus(e.message, 'err')));
$('cap-clipboard').addEventListener('click', () => pasteClipboardImage().catch((e) => setStatus(e.message, 'err')));
$('shot-remove').addEventListener('click', () => setShot(''));

// 貼上截圖
document.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'));
  if (!item) {
    // 在輸入欄位外貼上文字：當作區塊文字
    const tag = e.target?.tagName;
    const text = e.clipboardData?.getData('text/plain')?.trim();
    if (text && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
      e.preventDefault();
      fillDraft({ quote: text.slice(0, 5000), selector: '' });
      setStatus('剪貼簿文字已貼上，確認後送出。', 'ok');
    }
    return;
  }
  e.preventDefault();
  const reader = new FileReader();
  reader.onload = () => {
    setShot(reader.result);
    selector = '';
    setStatus('截圖已貼上，確認後送出。', 'ok');
  };
  reader.readAsDataURL(item.getAsFile());
});

$('send').addEventListener('click', async () => {
  $('send').disabled = true;
  try {
    setStatus('送出中…');
    let image = '';
    if (shotDataUrl) image = await uploadImageBlob(dataUrlToBlob(shotDataUrl));
    const result = await createClip({
      visibility: $('visibility').value,
      title: $('title').value.trim(),
      url: $('url').value.trim(),
      quote: $('quote').value.trim(),
      selector,
      text: $('note').value.trim(),
      image,
    });
    const { server } = await getSettings();
    setStatus(`已發佈（#${result.id}）。到 ${server} 查看。`, 'ok');
    $('quote').value = '';
    $('note').value = '';
    selector = '';
    setShot('');
  } catch (e) {
    setStatus(e.message, 'err');
  } finally {
    $('send').disabled = false;
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'mybook:pending-draft') {
    // 已即時處理，清掉暫存，避免下次開側邊欄又重跑舊草稿
    chrome.storage.session.remove('pendingDraft');
    handleDraft(message.draft);
  }
  if (message?.type === 'mybook:block-picked') {
    fillDraft({ title: message.title, url: message.url, quote: message.quote, selector: message.selector });
    setStatus('區塊已標記，確認後送出。', 'ok');
    // 背景也會存一份 pendingPick，延遲清除避免存入晚於清除而殘留
    setTimeout(() => chrome.storage.session.remove('pendingPick'), 500);
  }
});

(async () => {
  await refreshWho();
  const { pendingDraft, pendingPick } = await chrome.storage.session.get(['pendingDraft', 'pendingPick']);
  if (pendingDraft) {
    await chrome.storage.session.remove('pendingDraft');
    await handleDraft(pendingDraft);
  } else if (!pendingPick) {
    capturePage().catch(() => {});
  }
  // 側邊欄關閉期間標記的區塊，重新開啟時也要接回來
  if (pendingPick?.type === 'mybook:block-picked') {
    fillDraft({ title: pendingPick.title, url: pendingPick.url, quote: pendingPick.quote, selector: pendingPick.selector });
    setStatus('區塊已標記，確認後送出。', 'ok');
    await chrome.storage.session.remove('pendingPick');
  }
})();
