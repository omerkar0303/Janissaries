// Login and registration. The CSRF token from the response is kept in memory only.

import { api, ApiError } from '../api.js';
import { setSession } from '../session.js';
import { el, field, errorBox, bindForm, str, flash } from '../dom.js';
import { navigate } from '../router.js';
import { updateNav } from '../nav.js';

function authCard(title, subtitle, form, footer) {
  return el(
    'div',
    { class: 'auth-wrap' },
    el('div', { class: 'card auth-card' }, el('h1', {}, title), el('p', { class: 'muted' }, subtitle), form, footer)
  );
}

export function loginView({ view }) {
  const box = errorBox();
  const username = el('input', { name: 'username', autocomplete: 'username', maxlength: 64, required: true });
  const password = el('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true });

  const form = el(
    'form',
    { class: 'form', novalidate: true },
    box,
    field('Username', username),
    field('Password', password),
    el('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Log in')
  );

  bindForm(form, box, async (fd) => {
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { username: str(fd, 'username'), password: str(fd, 'password') },
        skipAuthRedirect: true,
      });
      setSession(data.user, data.csrfToken);
      updateNav();
      flash(`Welcome, ${data.user.username}.`, 'success');
      navigate('#/projects');
    } catch (err) {
      password.value = '';
      if (err.status === 401) err.message = 'Invalid username or password.';
      throw err;
    }
  });

  view.append(
    authCard(
      'Log in',
      'Sign in to your task board.',
      form,
      el('p', { class: 'auth-footer' }, 'No account yet? ', el('a', { href: '#/register' }, 'Create one'))
    )
  );
  username.focus();
}

export function registerView({ view }) {
  const box = errorBox();
  const username = el('input', { name: 'username', autocomplete: 'username', maxlength: 32, required: true });
  const email = el('input', { name: 'email', type: 'email', autocomplete: 'email', maxlength: 254, required: true });
  const password = el('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: true });
  const confirm = el('input', { name: 'confirm', type: 'password', autocomplete: 'new-password', required: true });

  // novalidate: the server's zod schema is the source of truth, and its errors are shown per field.
  const form = el(
    'form',
    { class: 'form', novalidate: true },
    box,
    field('Username', username, '3–32 characters: letters, digits, _ . -'),
    field('Email', email),
    field('Password', password, 'At least 12 characters (max 72 bytes).'),
    field('Confirm password', confirm),
    el('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Create account')
  );

  bindForm(form, box, async (fd) => {
    if (str(fd, 'password') !== str(fd, 'confirm')) {
      throw new ApiError(400, 'Passwords do not match.');
    }
    try {
      const data = await api('/api/auth/register', {
        method: 'POST',
        body: { username: str(fd, 'username'), email: str(fd, 'email'), password: str(fd, 'password') },
        skipAuthRedirect: true,
      });
      setSession(data.user, data.csrfToken);
      updateNav();
      flash(`Account created. Welcome, ${data.user.username}.`, 'success');
      navigate('#/projects');
    } catch (err) {
      password.value = '';
      confirm.value = '';
      throw err;
    }
  });

  view.append(
    authCard(
      'Create account',
      'New accounts always get the "user" role.',
      form,
      el('p', { class: 'auth-footer' }, 'Already registered? ', el('a', { href: '#/login' }, 'Log in'))
    )
  );
  username.focus();
}
