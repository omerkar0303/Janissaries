// Admin panel: list users, enable/disable accounts. The server checks role = 'admin' from the
// database on every request; the nav link is only hidden for convenience.

import { api } from '../api.js';
import { isMe } from '../session.js';
import { el, clear, errorBox, showError, viewError, badge, formatDate, showAlert } from '../dom.js';

export async function adminView(ctx) {
  const { view } = ctx;
  const tbody = el('tbody');
  const box = errorBox();
  const summary = el('p', { class: 'muted' });

  function row(u) {
    const self = isMe(u.id);
    return el(
      'tr',
      {},
      el('td', {}, el('a', { href: `#/users/${u.id}` }, u.username), self ? badge('you', 'owner') : null),
      el('td', {}, u.email),
      el('td', {}, badge(u.role, u.role === 'admin' ? 'admin' : 'user')),
      el('td', {}, u.is_disabled ? badge('disabled', 'disabled') : badge('active', 'active')),
      el('td', {}, formatDate(u.created_at)),
      el(
        'td',
        {},
        self
          ? el('span', { class: 'muted' }, 'Cannot change own account')
          : el('button', {
            type: 'button',
            class: u.is_disabled ? 'btn btn-sm' : 'btn btn-danger btn-sm',
            events: { click: () => toggle(u) },
          }, u.is_disabled ? 'Enable' : 'Disable')
      )
    );
  }

  async function toggle(u) {
    const disable = !u.is_disabled;
    if (disable && !window.confirm(`Disable ${u.username}? They are logged out immediately.`)) return;
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { is_disabled: disable } });
      showAlert(`${u.username} is now ${disable ? 'disabled' : 'active'}.`, 'success');
      await load();
    } catch (err) {
      showError(box, err);
    }
  }

  async function load() {
    box.hidden = true;
    const data = await api('/api/admin/users');
    if (ctx.stale()) return;
    clear(tbody);
    for (const u of data.users) tbody.append(row(u));
    const disabled = data.users.filter((u) => u.is_disabled).length;
    summary.textContent = `${data.users.length} users · ${disabled} disabled`;
  }

  try {
    await load();
  } catch (err) {
    if (!ctx.stale()) viewError(view, err);
    return;
  }
  if (ctx.stale()) return;

  view.append(
    el('div', { class: 'page-head' }, el('div', {}, el('h1', {}, 'Admin · Users', ' ', badge('admin', 'admin')), summary)),
    box,
    el(
      'div',
      { class: 'card table-wrap' },
      el(
        'table',
        { class: 'table' },
        el('thead', {}, el('tr', {}, ['User', 'Email', 'Role', 'Status', 'Joined', 'Action'].map((h) => el('th', { scope: 'col' }, h)))),
        tbody
      )
    ),
    el('p', { class: 'note' }, 'Admins can also see every project (including private ones) and delete projects, tasks, comments and attachments for moderation, but cannot edit other users’ content.')
  );
}
