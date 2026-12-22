'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2500);
}

async function load() {
  try {
    const { users, settings } = await api('/api/admin/users');
    $('admin-main').hidden = false;
    $('set-basic-max').value = settings.basic_max_bytes;
    $('set-premium-max').value = settings.premium_max_bytes;
    $('set-basic-image').checked = !!settings.basic_can_image;
    $('set-premium-image').checked = !!settings.premium_can_image;
    $('admin-users').innerHTML = users.map((u) => `
      <div class="admin-user">
        <span class="admin-user-name">@${esc(u.name)}${u.is_admin ? ' 👑' : ''}
          <span class="muted">${esc(u.email)} · ${t('{n} 篇', { n: u.posts })}</span></span>
        <select data-admin-tier="${u.id}" title="${t('用戶類型')}">
          <option value="basic" ${u.tier === 'basic' ? 'selected' : ''}>${t('基本')}</option>
          <option value="premium" ${u.tier === 'premium' ? 'selected' : ''}>${t('高等')}</option>
        </select>
        <label class="check"><input type="checkbox" data-admin-flag="${u.id}" ${u.is_admin ? 'checked' : ''}> ${t('管理員')}</label>
      </div>`).join('');
  } catch (e) {
    $('admin-error').hidden = false;
    $('admin-error').textContent = e.message === '需要管理員權限'
      ? t('需要管理員權限，請先用管理員帳號登入。') : e.message;
  }
}

$('admin-save-settings').addEventListener('click', async () => {
  try {
    await api('/api/admin/settings', {
      method: 'PUT',
      body: {
        basic_max_bytes: Number($('set-basic-max').value),
        premium_max_bytes: Number($('set-premium-max').value),
        basic_can_image: $('set-basic-image').checked ? 1 : 0,
        premium_can_image: $('set-premium-image').checked ? 1 : 0,
      },
    });
    toast(t('參數已儲存'));
  } catch (e) { toast(e.message); }
});
document.addEventListener('change', async (e) => {
  const tier = e.target.closest('[data-admin-tier]');
  const flag = e.target.closest('[data-admin-flag]');
  try {
    if (tier) {
      await api(`/api/admin/users/${tier.dataset.adminTier}`,
        { method: 'PATCH', body: { tier: tier.value } });
      toast(t('用戶類型已更新'));
    }
    if (flag) {
      await api(`/api/admin/users/${flag.dataset.adminFlag}`,
        { method: 'PATCH', body: { isAdmin: flag.checked } });
      toast(t('管理員設定已更新'));
      load();
    }
  } catch (err) { toast(err.message); load(); }
});

load();
