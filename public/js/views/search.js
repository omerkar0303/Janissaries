// F7 search: projects and tasks the caller is allowed to view (the server filters in SQL).
// The search term is only ever placed in input.value and text nodes.

import { api } from '../api.js';
import { el, field, errorBox, showError, emptyState, userLink, visibilityBadge } from '../dom.js';
import { navigate } from '../router.js';
import { statusBadge, priorityBadge } from './board.js';

export async function searchView(ctx) {
  const { view, query } = ctx;
  const q = (query.get('q') || '').trim();

  const input = el('input', { name: 'q', type: 'search', maxlength: 100, value: q, autocomplete: 'off' });
  const form = el(
    'form',
    { class: 'search-form card', role: 'search', novalidate: true },
    field('Search projects and tasks', input, 'Matches project names/descriptions and task titles/descriptions you can see.'),
    el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'btn btn-primary' }, 'Search'))
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const term = input.value.trim();
    navigate(term ? `#/search?q=${encodeURIComponent(term)}` : '#/search');
  });

  const navInput = document.querySelector('#nav-search input[name="q"]');
  if (navInput) navInput.value = q;

  const box = errorBox();
  const results = el('div');
  view.append(el('h1', {}, 'Search'), form, box, results);
  input.focus();
  if (!q) return;

  try {
    const data = await api('/api/search', { query: { q, limit: 50 } });
    if (ctx.stale()) return;

    results.append(
      el('h2', { class: 'results-head' }, `Results for “${q}”`),
      el(
        'section',
        { class: 'card' },
        el('h3', {}, `Projects (${data.projects.length})`),
        data.projects.length
          ? el('ul', { class: 'result-list' }, data.projects.map((p) => el(
            'li',
            {},
            el('a', { href: `#/projects/${p.id}` }, p.name), ' ', visibilityBadge(p.visibility),
            el('span', { class: 'muted' }, ' · owner '), userLink(p.owner)
          )))
          : emptyState('No matching projects.')
      ),
      el(
        'section',
        { class: 'card' },
        el('h3', {}, `Tasks (${data.tasks.length})`),
        data.tasks.length
          ? el('ul', { class: 'result-list' }, data.tasks.map((t) => el(
            'li',
            {},
            el('a', { href: `#/tasks/${t.id}` }, t.title), ' ', statusBadge(t.status), ' ', priorityBadge(t.priority),
            el('span', { class: 'muted' }, ' · '), el('a', { href: `#/projects/${t.project_id}` }, 'open project')
          )))
          : emptyState('No matching tasks.')
      )
    );
  } catch (err) {
    if (!ctx.stale()) showError(box, err);
  }
}
