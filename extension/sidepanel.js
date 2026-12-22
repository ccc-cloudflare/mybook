import { t, initI18n, applyI18n, getLang } from './i18n.js';
import { pickTitle, tabTitle, resolveTitle, freshPending } from './title.js';
import {
  getSettings, setServer, ensureHostPermission, login, logout,
  setPersonalToken, getMe, uploadImageBlob, createClip, dataUrlToBlob, apiFetch,
} from './lib.js';

const $ = (id) => document.getElementById(id);
let shotDataUrl = '';
let selector = '';
let selectedTags = [];
// 使用者手填過的欄位，晚到的 pendingDraft/擷取不准覆寫（手填標題被清掉、
// 網址被舊草稿帶入的根因）；只有使用者主動按分享此頁才強制覆寫
const userEdited = { title: false, url: false, note: false };
const appliedPendingIds = new Set();
// 可見範圍是使用者的長期偏好：送出後不重置，存 chrome.storage.local，
// 下次開側邊欄還原上次選擇（第一次沒有記錄時用 HTML 預設的私人）
const VISIBILITIES = ['private', 'followers', 'public'];
function setVisibility(value) {
  if (!VISIBILITIES.includes(value)) return;
  $('visibility').value = value;
  chrome.storage.local.set({ visibility: value }).catch(() => {});
}
async function restoreVisibility() {
  const { visibility } = await chrome.storage.local.get('visibility').catch(() => ({}));
  if (VISIBILITIES.includes(visibility)) $('visibility').value = visibility;
}
for (const id of ['title', 'url', 'note']) {
  document.addEventListener('input', (e) => { if (e.target?.id === id) userEdited[id] = true; });
}

function setStatus(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind;
}
// 「已發佈（連結）」：連結用 DOM 建立（不拼 innerHTML），id 驗證數字、
// server 以 URL 解析組深連結，避免 XSS / javascript: 之類的 href
function setStatusPublished(server, id) {
  const el = $('status');
  el.className = 'ok';
  el.textContent = '';
  const numId = Number(id);
  let href = '';
  try {
    const u = new URL(server);
    if ((u.protocol === 'https:' || u.protocol === 'http:') && Number.isInteger(numId) && numId > 0) {
      u.pathname = '/';
      u.search = `?post=${numId}`;
      u.hash = '';
      href = u.href;
    }
  } catch { /* server 格式不對就只顯示文字 */ }
  if (!href) { el.textContent = t('已發佈'); return; }
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = t('連結');
  el.append(`${t('已發佈')}（`, a, '）');
}
async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error(t('找不到目前分頁'));
  return tab;
}
// 草稿「筆記 / 區塊文字」欄位預設空白、不自動抓取填入；
// 只有使用者主動貼上剪貼簿文字、或主動標記區塊時才附加進來，不覆蓋已有內容
function appendNote(text) {
  const add = String(text || '').trim();
  if (!add) return;
  const cur = $('note').value.trim();
  if (cur.includes(add)) return; // 重複擷取同一段不重複附加
  $('note').value = cur ? `${cur}\n\n${add}` : add;
}
function fillDraft(draft = {}, { force = false } = {}) {
  if (draft.visibility) setVisibility(draft.visibility);
  // 非強制填入只填空欄位且不碰使用者手填過的欄位
  if (draft.title != null && (force || (!userEdited.title && !$('title').value))) $('title').value = draft.title;
  if (draft.url != null && (force || (!userEdited.url && !$('url').value))) $('url').value = draft.url;
  // 一般 draft.quote / draft.text（自動擷取的 caption 等）不填筆記欄位；
  // 標記區塊是使用者主動點選，block-picked 處理時才另外 appendNote
  selector = 'selector' in draft ? (draft.selector || '') : selector;
  if (draft.imageDataUrl) setShot(draft.imageDataUrl);
}
// ---------- hashtag chips ----------
function renderTags() {
  const box = $('tag-chips');
  box.textContent = '';
  for (const tag of selectedTags) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.append(`#${tag}`);
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = '×';
    del.title = t('移除標籤');
    del.setAttribute('aria-label', t('移除標籤'));
    del.addEventListener('click', () => {
      selectedTags = selectedTags.filter((x) => x !== tag);
      renderTags();
    });
    chip.append(del);
    box.append(chip);
  }
}
function addTag(raw) {
  const tag = String(raw || '').trim().replace(/^#+/, '').replace(/[\s#,，]+/g, '').toLowerCase();
  if (!tag || selectedTags.includes(tag)) return;
  selectedTags.push(tag);
  renderTags();
}
// 輸入框裡還沒按 Enter 的標籤，送出前先收進 chips
function flushTagInput() {
  if ($('tag-input').value.trim()) {
    addTag($('tag-input').value);
    $('tag-input').value = '';
  }
}
async function loadFrequentTags() {
  try {
    const { tags } = await apiFetch('/api/tags?zone=private');
    const list = (tags || []).slice(0, 12);
    if (!list.length) { $('tag-frequent').hidden = true; return; }
    const box = $('tag-frequent-list');
    box.textContent = '';
    for (const { tag } of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'freq-chip';
      b.textContent = `#${tag}`;
      b.addEventListener('click', () => addTag(tag));
      box.append(b);
    }
    $('tag-frequent').hidden = false;
  } catch {
    $('tag-frequent').hidden = true;
  }
}

function setShot(dataUrl) {
  shotDataUrl = dataUrl || '';
  $('shot-wrap').hidden = !shotDataUrl;
  if (shotDataUrl) $('shot').src = shotDataUrl;
}

// 從目前分頁只讀 title/網址（activeTab 授權範圍內）；
// 不抓 og/meta/DOM caption，標題沒有就留空白給使用者自己填
async function pageInfo(tab) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({ title: document.title, url: location.href }),
    });
    return result;
  } catch {
    return { title: tab.title || '', url: tab.url || '' };
  }
}

async function capturePage({ force = true } = {}) {
  const tab = await currentTab();
  const info = await pageInfo(tab);
  const title = pickTitle(info);
  fillDraft({ title, url: info.url, selector: '' }, { force });
  // 只自動填分頁 title/網址；沒有 title 就留空白，筆記預設空白
  setStatus('');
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
    await chrome.tabs.sendMessage(tab.id, { type: 'mybook:pick-block', lang: getLang() });
  });
  setStatus(t('回到網頁，點一下要標記的區塊。'));
}
// 文字/截圖都由使用者自己複製/剪到剪貼簿，extension 只負責貼上上傳。
// 一個按鈕自動判斷：有圖片當截圖，否則讀文字；兩者都有優先圖片並提示。
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
async function fillFromTab() {
  const tab = await currentTab().catch(() => null);
  // 貼上剪貼簿只在欄位空白時順手帶目前分頁，不覆寫手填/已清空的欄位
  fillDraft({ selector: '', title: tabTitle(tab?.title), url: tab?.url || '' });
}
async function pasteClipboard() {
  let imageBlob = null;
  let text = '';
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.find((type) => type.startsWith('image/'));
      if (imageType && !imageBlob) imageBlob = await item.getType(imageType);
      if (item.types.includes('text/plain') && !text) {
        text = (await (await item.getType('text/plain')).text()).trim();
      }
    }
  } catch {
    // clipboard.read 不可用時退回 readText，至少文字能貼
    try { text = (await navigator.clipboard.readText()).trim(); } catch { /* 下面統一報錯 */ }
    if (!text) {
      throw new Error(t('讀不到剪貼簿。請先複製文字或剪好截圖，再在面板按 ⌘V / Ctrl+V 貼上。'));
    }
  }
  if (imageBlob) {
    await fillFromTab();
    setShot(await blobToDataUrl(imageBlob));
    setStatus('');
    return;
  }
  if (text) {
    await fillFromTab();
    appendNote(text.slice(0, 5000));
    setStatus('');
    return;
  }
  throw new Error(t('剪貼簿裡沒有文字或圖片。先複製文字，或剪好截圖（Mac ⌘⇧⌃4，Windows：Win+Shift+S）後再貼上。'));
}

async function refreshWho() {
  const { server, auth } = await getSettings();
  $('server').value = server;
  $('open-mybook').href = server;
  if (!auth?.accessToken) {
    $('who').textContent = t('未登入');
    $('login').hidden = false;
    $('logout').hidden = true;
    $('tag-frequent').hidden = true;
    return;
  }
  try {
    const { user } = await getMe();
    $('who').textContent = `@${user.name}`;
    $('login').hidden = true;
    $('logout').hidden = false;
    loadFrequentTags();
  } catch (e) {
    $('who').textContent = t('登入失效：{msg}', { msg: e.message });
    $('login').hidden = false;
    $('logout').hidden = true;
    $('tag-frequent').hidden = true;
  }
}

async function handleDraft(draft) {
  if (!draft) return;
  if (draft.title != null) draft = { ...draft, title: tabTitle(draft.title) };
  fillDraft(draft);
  try {
    if (draft.action === 'share-page') await capturePage({ force: false });
  } catch (e) {
    setStatus(e.message, 'err');
  }
}

$('settings-toggle').addEventListener('click', () => {
  const open = $('settings').hidden;
  $('settings').hidden = !open;
  $('settings-toggle').setAttribute('aria-expanded', String(open));
});
$('tag-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ' || e.key === ',' || e.key === '，') {
    e.preventDefault();
    flushTagInput();
  }
});

$('server-save').addEventListener('click', async () => {
  try {
    const server = await setServer($('server').value);
    await ensureHostPermission(server);
    setStatus(t('伺服器已設定：{server}', { server }), 'ok');
    refreshWho();
  } catch (e) { setStatus(e.message, 'err'); }
});
$('login').addEventListener('click', async () => {
  try {
    setStatus(t('開啟 mybook 授權頁…'));
    await login();
    setStatus(t('登入成功。'), 'ok');
    refreshWho();
  } catch (e) { setStatus(e.message, 'err'); }
});
$('logout').addEventListener('click', async () => {
  await logout();
  setStatus(t('已登出。'));
  refreshWho();
});
$('pat-save').addEventListener('click', async () => {
  if (!$('pat').value.trim()) return;
  await setPersonalToken($('pat').value);
  $('pat').value = '';
  setStatus(t('個人 token 已儲存。'), 'ok');
  refreshWho();
});

$('visibility').addEventListener('change', () => setVisibility($('visibility').value));
$('cap-page').addEventListener('click', () => capturePage().catch((e) => setStatus(e.message, 'err')));
$('cap-block').addEventListener('click', () => startPicker('block').catch((e) => setStatus(e.message, 'err')));
$('cap-clipboard').addEventListener('click', () => pasteClipboard().catch((e) => setStatus(e.message, 'err')));
$('shot-remove').addEventListener('click', () => setShot(''));

// ⌘V 貼上：圖片/文字自動判斷，兩者都有優先圖片並提示
document.addEventListener('paste', (e) => {
  const items = [...(e.clipboardData?.items || [])];
  const imageItem = items.find((it) => it.type.startsWith('image/'));
  const text = e.clipboardData?.getData('text/plain')?.trim() || '';
  if (!imageItem) {
    // 在輸入欄位外貼上文字：附加到筆記欄位
    const tag = e.target?.tagName;
    if (text && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
      e.preventDefault();
      appendNote(text.slice(0, 5000));
      selector = '';
      setStatus('');
    }
    return;
  }
  e.preventDefault();
  const reader = new FileReader();
  reader.onload = () => {
    setShot(reader.result);
    selector = '';
    setStatus('');
  };
  reader.readAsDataURL(imageItem.getAsFile());
});

$('send').addEventListener('click', async () => {
  $('send').disabled = true;
  // 先同步快照欄位再 await：上傳期間晚到的草稿/擷取不能改變這次送出的內容，
  // 送出的 url/title 只來自按下送出當下畫面上的值
  flushTagInput();
  let text = $('note').value.trim();
  const missing = selectedTags.filter((tag) => !text.includes(`#${tag}`));
  if (missing.length) text = `${text}\n${missing.map((tag) => `#${tag}`).join(' ')}`.trim();
  const payload = {
    visibility: $('visibility').value,
    title: resolveTitle($('title').value, $('url').value), // 標題空白就用網址當標題
    url: $('url').value.trim(),
    quote: '', // 區塊文字已併入筆記欄位（text），quote 保留空字串相容後端
    selector,
    text,
    image: '',
  };
  const shotSnapshot = shotDataUrl;
  try {
    setStatus(t('送出中…'));
    if (shotSnapshot) payload.image = await uploadImageBlob(dataUrlToBlob(shotSnapshot));
    const result = await createClip(payload);
    const { server } = await getSettings();
    setStatusPublished(server, result.id);
    // 送出成功後清空欄位回到初始狀態（只顯示 placeholder）；
    // 可見範圍保留使用者設定，不重置，並確保已存入 storage
    setVisibility(payload.visibility);
    $('title').value = '';
    $('url').value = '';
    $('note').value = '';
    $('tag-input').value = '';
    selectedTags = [];
    renderTags();
    selector = '';
    setShot('');
    userEdited.title = userEdited.url = userEdited.note = false;
    chrome.storage.session.remove(['pendingDraft', 'pendingPick']).catch(() => {});
    loadFrequentTags();
  } catch (e) {
    setStatus(e.message, 'err');
  } finally {
    $('send').disabled = false;
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'mybook:pending-draft') {
    // 已即時處理，清掉暫存，避免下次開側邊欄又重跑舊草稿；同一草稿只套用一次
    chrome.storage.session.remove('pendingDraft');
    if (message.draft?.id && appliedPendingIds.has(message.draft.id)) return;
    if (message.draft?.id) appliedPendingIds.add(message.draft.id);
    handleDraft(message.draft);
  }
  if (message?.type === 'mybook:block-picked') {
    fillDraft({ title: tabTitle(message.title), url: message.url, selector: message.selector });
    appendNote(message.text);
    setStatus('');
    // 背景也會存一份 pendingPick，延遲清除避免存入晚於清除而殘留
    setTimeout(() => chrome.storage.session.remove('pendingPick'), 500);
  }
});

(async () => {
  await initI18n();
  applyI18n();
  await restoreVisibility();
  // 先處理 pending 再 refreshWho（網路慢時草稿晚到會覆寫使用者已手填的欄位）；
  // 過期/舊版無時間戳的暫存直接丟棄，不帶入舊網址
  const { pendingDraft, pendingPick } = await chrome.storage.session.get(['pendingDraft', 'pendingPick']);
  await chrome.storage.session.remove(['pendingDraft', 'pendingPick']);
  if (freshPending(pendingDraft) && !(pendingDraft.id && appliedPendingIds.has(pendingDraft.id))) {
    if (pendingDraft.id) appliedPendingIds.add(pendingDraft.id);
    await handleDraft(pendingDraft);
  }
  // 初始標題/網址空白，按分享此頁才擷取
  // 側邊欄關閉期間標記的區塊，重新開啟時也要接回來（同樣只接新鮮的）
  if (pendingPick?.type === 'mybook:block-picked' && freshPending(pendingPick)) {
    fillDraft({ title: tabTitle(pendingPick.title), url: pendingPick.url, selector: pendingPick.selector });
    appendNote(pendingPick.text);
    setStatus('');
  }
  await refreshWho();
})();
