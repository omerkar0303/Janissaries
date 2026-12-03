// Own profile (private fields visible and editable) and other users' public profiles.

import { api } from '../api.js';
import { updateUser, isMe } from '../session.js';
import { el, field, errorBox, bindForm, str, badge, formatDate, viewError, showAlert } from '../dom.js';
import { updateNav } from '../nav.js';

function dl(rows) {
  return el('dl', { class: 'details' }, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
}

function orNone(value) {
  return value ? value : el('span', { class: 'muted' }, '—');
}

export async function profileView(ctx) {
  const { view } = ctx;
  let me;
  try {
    me = (await api('/api/auth/me')).user;
  } catch (err) {
    if (!ctx.stale()) viewError(view, err);
    return;
  }
  if (ctx.stale()) return;
  updateUser(me);
  updateNav();

  const info = el('div');
  function renderInfo() {
    info.replaceChildren(
      dl([
        ['Username', me.username],
        ['Role', badge(me.role, me.role === 'admin' ? 'admin' : 'user')],
        ['Email (private)', me.email],
        ['Phone (private)', orNone(me.phone)],
        ['Bio (public)', orNone(me.bio)],
        ['Private bio', orNone(me.private_bio)],
        ['Member since', formatDate(me.created_at)],
      ])
    );
  }

  const box = errorBox();
  const form = el(
    'form',
    { class: 'form', novalidate: true },
    el('h2', {}, 'Edit profile'),
    box,
    field('Bio', el('textarea', { name: 'bio', rows: 3, maxlength: 1000, value: me.bio || '' }), 'Visible to every logged-in user.'),
    field('Private bio', el('textarea', { name: 'private_bio', rows: 3, maxlength: 1000, value: me.private_bio || '' }), 'Only you and admins can see this.'),
    field('Phone', el('input', { name: 'phone', type: 'tel', maxlength: 20, value: me.phone || '' }), 'Optional. Digits, spaces, + ( ) - · 7–20 characters.'),
    el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'btn btn-primary' }, 'Save profile'))
  );
  bindForm(form, box, async (fd) => {
    const toNull = (v) => (v.trim() === '' ? null : v);
    const data = await api(`/api/users/${me.id}`, {
      method: 'PATCH',
      body: { bio: toNull(str(fd, 'bio')), private_bio: toNull(str(fd, 'private_bio')), phone: toNull(str(fd, 'phone')) },
    });
    me = data.user;
    updateUser(me);
    renderInfo();
    showAlert('Profile saved.', 'success');
  });

  renderInfo();
  view.append(
    el('h1', {}, 'My profile'),
    el('div', { class: 'two-col' }, el('section', { class: 'card' }, el('h2', {}, 'Details'), info), el('section', { class: 'card' }, form))
  );
}

export async function publicProfileView(ctx) {
  const { view, params } = ctx;
  let profile;
  try {
    profile = (await api(`/api/users/${params.id}`)).profile;
  } catch (err) {
    if (!ctx.stale()) viewError(view, err);
    return;
  }
  if (ctx.stale()) return;

  view.append(
    el('h1', {}, profile.username),
    el(
      'section',
      { class: 'card narrow-card' },
      dl([
        ['Username', profile.username],
        ['Bio', orNone(profile.bio)],
        ['Member since', formatDate(profile.created_at)],
      ]),
      el('p', { class: 'muted' }, 'Only public profile fields are shown. Email, phone and private bio stay private.'),
      isMe(profile.id) ? el('p', {}, el('a', { href: '#/profile' }, 'Edit my profile →')) : null
    )
  );
}
