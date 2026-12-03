// Entry point: restore the session from the server, wire the nav, start the router.

import { api, setUnauthorizedHandler } from './api.js';
import { setSession, clearSession } from './session.js';
import { showAlert, flash } from './dom.js';
import { updateNav } from './nav.js';
import { route, render, navigate } from './router.js';
import { loginView, registerView } from './views/auth.js';
import { projectsView } from './views/projects.js';
import { boardView } from './views/board.js';
import { taskView } from './views/task.js';
import { searchView } from './views/search.js';
import { profileView, publicProfileView } from './views/profile.js';
import { adminView } from './views/admin.js';

function wireNav() {
  document.getElementById('logout').addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // Even if the server call fails, forget the session locally.
    }
    clearSession();
    updateNav();
    flash('You have been logged out.', 'info');
    navigate('#/login');
  });

  const searchForm = document.getElementById('nav-search');
  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const q = String(searchForm.elements.namedItem('q').value || '').trim();
    navigate(q ? `#/search?q=${encodeURIComponent(q)}` : '#/search');
  });

  // "/" focuses the search box (handy during a demo).
  document.addEventListener('keydown', (event) => {
    const t = event.target;
    const typing = t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (event.key === '/' && !typing && !document.getElementById('nav').hidden) {
      event.preventDefault();
      searchForm.elements.namedItem('q').focus();
    }
  });
}

function registerRoutes() {
  route('/login', loginView, { public: true });
  route('/register', registerView, { public: true });
  route('/projects', projectsView);
  route('/projects/:id', boardView);
  route('/tasks/:id', taskView);
  route('/search', searchView);
  route('/profile', profileView);
  route('/users/:id', publicProfileView);
  route('/admin', adminView, { admin: true });
}

async function boot() {
  setUnauthorizedHandler(() => {
    updateNav();
    flash('Your session has expired. Please log in again.', 'warning');
    navigate('#/login');
  });

  try {
    const data = await api('/api/auth/me', { skipAuthRedirect: true });
    setSession(data.user, data.csrfToken);
  } catch (err) {
    clearSession();
    if (err.status !== 401) showAlert(err.message, 'error');
  }

  updateNav();
  wireNav();
  registerRoutes();
  window.addEventListener('hashchange', render);
  await render();
}

boot();
