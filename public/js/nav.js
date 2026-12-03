// Header navigation state (username, role badge, admin link). Text only.

import { getUser, isAdmin } from './session.js';

export function updateNav() {
  const nav = document.getElementById('nav');
  const user = getUser();
  nav.hidden = !user;
  document.getElementById('nav-admin').hidden = !isAdmin();
  document.getElementById('nav-username').textContent = user ? user.username : '';
  const role = document.getElementById('nav-role');
  role.textContent = user ? user.role : '';
  role.className = `badge badge-${isAdmin() ? 'admin' : 'user'}`;
}
