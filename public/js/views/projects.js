// Dashboard: projects the caller may see (own + public; admins: all), filters, create form.

import { api } from '../api.js';
import { getUser, isAdmin, isMe } from '../session.js';
import {
  el, clear, field, selectEl, errorBox, bindForm, str, badge, formatDate,
  userLink, visibilityBadge, emptyState, showError, flash,
} from '../dom.js';
import { navigate } from '../router.js';

const PAGE_SIZE = 24;

export const VISIBILITY_OPTIONS = [
  ['private', 'Private — only me (and admins)'],
  ['public', 'Public — every logged-in user'],
];

function projectCard(p) {
  return el(
    'article',
    { class: 'card project-card' },
    el(
      'div',
      { class: 'card-head' },
      el('h3', {}, el('a', { href: `#/projects/${p.id}` }, p.name)),
      visibilityBadge(p.visibility)
    ),
    p.description ? el('p', { class: 'clamp' }, p.description) : el('p', { class: 'muted' }, 'No description.'),
    el(
      'p',
      { class: 'meta' },
      'Owner: ',
      userLink(p.owner),
      isMe(p.owner && p.owner.id) ? badge('you', 'owner') : null,
      ' · Updated ',
      formatDate(p.updated_at)
    )
  );
}

function createForm(onCreated) {
  const box = errorBox();
  const form = el(
    'form',
    { class: 'form card', novalidate: true, hidden: true },
    el('h2', {}, 'New project'),
    box,
    field('Name', el('input', { name: 'name', maxlength: 100, required: true })),
    field('Description', el('textarea', { name: 'description', rows: 3, maxlength: 2000 })),
    field('Visibility', selectEl('visibility', VISIBILITY_OPTIONS, 'private')),
    el(
      'div',
      { class: 'actions' },
      el('button', { type: 'submit', class: 'btn btn-primary' }, 'Create project'),
      el('button', { type: 'button', class: 'btn btn-ghost', events: { click: () => { form.hidden = true; } } }, 'Cancel')
    )
  );
  bindForm(form, box, async (fd) => {
    const body = { name: str(fd, 'name'), visibility: str(fd, 'visibility') };
    const description = str(fd, 'description');
    if (description) body.description = description;
    const data = await api('/api/projects', { method: 'POST', body });
    flash('Project created.', 'success');
    onCreated(data.project);
  });
  return form;
}

export async function projectsView(ctx) {
  const { view } = ctx;
  const user = getUser();
  const filters = { visibility: '', mine: '', q: '', sort: 'updated_at', order: 'desc' };
  let offset = 0;

  const listBox = errorBox();
  const grid = el('div', { class: 'grid' });
  const moreBtn = el('button', { type: 'button', class: 'btn btn-ghost', hidden: true }, 'Load more');

  const form = createForm((project) => navigate(`#/projects/${project.id}`));
  const newBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-primary',
      events: { click: () => { form.hidden = !form.hidden; if (!form.hidden) form.elements.namedItem('name').focus(); } },
    },
    '+ New project'
  );

  const filterForm = el(
    'form',
    { class: 'filters', novalidate: true },
    field('Visibility', selectEl('visibility', [['', 'All'], ['public', 'Public'], ['private', 'Private']], '')),
    field('Show', selectEl('mine', [['', 'Everything I can see'], ['true', 'Only my projects']], '')),
    field('Name contains', el('input', { name: 'q', type: 'search', maxlength: 100 })),
    field('Sort by', selectEl('sort', [['updated_at', 'Last updated'], ['created_at', 'Created'], ['name', 'Name']], 'updated_at')),
    field('Order', selectEl('order', [['desc', 'Descending'], ['asc', 'Ascending']], 'desc')),
    el('div', { class: 'filters-actions' }, el('button', { type: 'submit', class: 'btn' }, 'Apply'))
  );

  async function load(append) {
    if (!append) offset = 0;
    listBox.hidden = true;
    try {
      const data = await api('/api/projects', {
        query: { ...filters, q: filters.q.trim(), limit: PAGE_SIZE, offset },
      });
      if (ctx.stale()) return;
      if (!append) clear(grid);
      for (const p of data.projects) grid.append(projectCard(p));
      if (!append && data.projects.length === 0) grid.append(emptyState('No projects match these filters.'));
      offset += data.projects.length;
      moreBtn.hidden = data.projects.length < PAGE_SIZE;
    } catch (err) {
      if (ctx.stale()) return;
      showError(listBox, err);
    }
  }

  filterForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const fd = new FormData(filterForm);
    for (const key of Object.keys(filters)) filters[key] = str(fd, key);
    load(false);
  });
  moreBtn.addEventListener('click', () => load(true));

  view.append(
    el(
      'div',
      { class: 'page-head' },
      el('div', {}, el('h1', {}, 'Projects'), el('p', { class: 'muted' },
        isAdmin()
          ? 'As an admin you see every project, including private ones.'
          : `Signed in as ${user.username}. You see your own projects and all public projects.`)),
      newBtn
    ),
    form,
    filterForm,
    listBox,
    grid,
    el('div', { class: 'center' }, moreBtn)
  );
  await load(false);
}
