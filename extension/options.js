import { getSettings, setServer, ensureHostPermission } from './lib.js';

const $ = (id) => document.getElementById(id);
getSettings().then(({ server }) => { $('server').value = server; });
$('save').addEventListener('click', async () => {
  try {
    const server = await setServer($('server').value);
    const granted = await ensureHostPermission(server);
    $('status').textContent = granted ? `已儲存：${server}` : '已儲存，但未授權存取該網域，登入時會再詢問。';
    $('status').className = 'ok';
  } catch (e) {
    $('status').textContent = e.message;
    $('status').className = 'err';
  }
});
