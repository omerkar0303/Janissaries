// Hash router (#/path?query). Hash routing means the server never needs an SPA fallback:
// unknown paths keep their real 404, and unknown /api/* paths keep returning JSON 404.

import { clear, el, flushAlert, UUID_RE } from './dom.js';
import { isLoggedIn, isAdmin } from './session.js';

const routes = [];
let renderSeq = 0;

/**
 * route('/projects/:id', handler, { public, admin })
 * Every :param must be a UUID; anything else never reaches the API.
 */
export function route(pattern, handler, options = {}) {
  routes.push({ parts: pattern.split('/').filter(Boolean), handler, options });
}

export function navigate(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function parseHash() {
  const raw = location.hash.startsWith('#') ? location.hash.slice(1) : '';
  const qIndex = raw.indexOf('?');
  const path = qIndex === -1 ? raw : raw.slice(0, qIndex);
  const query = new URLSearchParams(qIndex === -1 ? '' : raw.slice(qIndex + 1));
  return { parts: path.split('/').filter(Boolean), query };
}

function match(parts) {
  for (const r of routes) {
    if (r.parts.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      const p = r.parts[i];
      if (p.startsWith(':')) {
        if (!UUID_RE.test(parts[i])) {
          ok = false;
          break;
        }
        params[p.slice(1)] = parts[i].toLowerCase();
      } else if (p !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { route: r, params };
  }
  return null;
}

function setActiveNav(section) {
  for (const a of document.querySelectorAll('[data-nav]')) {
    a.classList.toggle('active', a.dataset.nav === section);
  }
}

function notFound(view) {
  view.append(
    el(
      'div',
      { class: 'card' },
      el('h1', {}, 'Not found'),
      el('p', { class: 'muted' }, 'This page does not exist, or you do not have access to it.'),
      el('p', {}, el('a', { href: '#/projects' }, '← Back to projects'))
    )
  );
}

export async function render() {
  const seq = ++renderSeq;
  const view = document.getElementById('view');
  const { parts, query } = parseHash();

  if (parts.length === 0) {
    navigate(isLoggedIn() ? '#/projects' : '#/login');
    return;
  }

  const found = match(parts);
  if (found && !found.route.options.public && !isLoggedIn()) {
    navigate('#/login');
    return;
  }
  if (found && found.route.options.public && isLoggedIn()) {
    navigate('#/projects');
    return;
  }

  flushAlert();
  clear(view);
  setActiveNav(parts[0]);

  if (!found) {
    notFound(view);
    return;
  }
  if (found.route.options.admin && !isAdmin()) {
    // Cosmetic only: the server rejects non-admins with 403 regardless.
    notFound(view);
    return;
  }

  const ctx = {
    view,
    params: found.params,
    query,
    /** True once the user has navigated elsewhere: async views stop rendering. */
    stale: () => seq !== renderSeq,
  };
  await found.route.handler(ctx);
}
