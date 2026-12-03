// Safe DOM helpers. All text (usernames, names, descriptions, comments, filenames, search
// terms, server messages) becomes text nodes. HTML strings are never parsed anywhere.

import { ApiError } from './api.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Links may only point inside the app (#/...) or to the access-checked download endpoint.
const SAFE_HREF = /^(#\/[A-Za-z0-9/_?=&%.~*'()!-]*|\/api\/attachments\/[0-9a-f-]{36}\/download)$/i;
const ATTR_NAME = /^[a-z][a-z0-9-]*$/;
const FORBIDDEN_ATTRS = new Set(['style', 'src', 'srcdoc', 'action', 'formaction', 'xlink:href']);
const BOOLEAN_PROPS = new Set(['checked', 'disabled', 'selected', 'hidden', 'required', 'multiple']);
const VARIANT_RE = /^[a-z-]{1,20}$/;

function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/**
 * el('a', { class: 'x', href: '#/projects' }, 'text', otherNode)
 * Special props: class, value, events ({ click: fn }), and boolean props.
 * Event-handler attributes, style, and unsafe URLs are refused.
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') {
      node.className = String(value);
    } else if (key === 'events') {
      for (const [type, handler] of Object.entries(value)) node.addEventListener(type, handler);
    } else if (key === 'value') {
      node.value = String(value);
    } else if (BOOLEAN_PROPS.has(key)) {
      node[key] = Boolean(value);
    } else if (key === 'href') {
      const href = String(value);
      if (!SAFE_HREF.test(href)) throw new Error('Refusing unsafe link');
      node.setAttribute('href', href);
    } else {
      const name = key.toLowerCase();
      if (!ATTR_NAME.test(name) || name.startsWith('on') || FORBIDDEN_ATTRS.has(name)) {
        throw new Error('Refusing unsafe attribute');
      }
      node.setAttribute(name, value === true ? '' : String(value));
    }
  }
  appendChildren(node, children);
  return node;
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

export function badge(text, variant = 'neutral') {
  const v = VARIANT_RE.test(String(variant)) ? variant : 'neutral';
  return el('span', { class: `badge badge-${v}` }, text);
}

export function formatDate(iso, withTime = false) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return withTime
    ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : d.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------- Global alert banner ----------

let queuedFlash = null;

export function showAlert(text, kind = 'info') {
  const box = document.getElementById('alert');
  if (!box) return;
  box.className = `alert alert-${VARIANT_RE.test(kind) ? kind : 'info'}`;
  box.textContent = text;
  box.hidden = false;
}

export function hideAlert() {
  const box = document.getElementById('alert');
  if (box) {
    box.hidden = true;
    box.textContent = '';
  }
}

/** Show a message after the next navigation. */
export function flash(text, kind = 'info') {
  queuedFlash = { text, kind };
}

/** Called by the router before each view renders. */
export function flushAlert() {
  if (queuedFlash) {
    showAlert(queuedFlash.text, queuedFlash.kind);
    queuedFlash = null;
  } else {
    hideAlert();
  }
}

// ---------- Forms ----------

let fieldSeq = 0;

const FIELD_LABELS = {
  username: 'Username',
  email: 'Email',
  password: 'Password',
  name: 'Name',
  description: 'Description',
  visibility: 'Visibility',
  title: 'Title',
  status: 'Status',
  priority: 'Priority',
  due_date: 'Due date',
  position: 'Position',
  body: 'Comment',
  bio: 'Bio',
  private_bio: 'Private bio',
  phone: 'Phone',
  q: 'Search',
  file: 'File',
};

export function field(labelText, control, hint) {
  if (!control.id) control.id = `f-${++fieldSeq}`;
  return el(
    'div',
    { class: 'field' },
    el('label', { for: control.id }, labelText),
    control,
    hint ? el('small', { class: 'hint' }, hint) : null
  );
}

/** <select> from [[value, label], ...]. */
export function selectEl(name, options, selected) {
  return el(
    'select',
    { name },
    options.map(([value, label]) => el('option', { value, selected: value === selected }, label))
  );
}

export function errorBox() {
  return el('div', { class: 'alert alert-error', role: 'alert', hidden: true });
}

/** Renders an error (and the server's per-field validation details) as text. */
export function showError(box, err) {
  clear(box);
  const message = err instanceof ApiError ? err.message : 'Something went wrong. Please try again.';
  box.append(el('p', {}, message));
  if (err instanceof ApiError && err.details.length > 0) {
    box.append(
      el(
        'ul',
        {},
        err.details.map((d) => {
          const label = d && d.field ? FIELD_LABELS[d.field] || String(d.field) : null;
          const text = d && typeof d.message === 'string' ? d.message : 'Invalid value';
          return el('li', {}, label ? `${label}: ${text}` : text);
        })
      )
    );
  }
  box.hidden = false;
}

export function hideError(box) {
  clear(box);
  box.hidden = true;
}

/**
 * Wires a form's submit to an async handler. Server validation errors are shown in `box`
 * and the offending inputs are marked aria-invalid.
 */
export function bindForm(form, box, handler) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideError(box);
    for (const n of form.querySelectorAll('[aria-invalid]')) n.removeAttribute('aria-invalid');
    const buttons = form.querySelectorAll('button');
    for (const b of buttons) b.disabled = true;
    try {
      await handler(new FormData(form));
    } catch (err) {
      showError(box, err);
      if (err instanceof ApiError) {
        for (const d of err.details) {
          const input = d && d.field ? form.elements.namedItem(String(d.field)) : null;
          if (input && input.setAttribute) input.setAttribute('aria-invalid', 'true');
        }
      }
    } finally {
      for (const b of buttons) b.disabled = false;
    }
  });
  return form;
}

/** Text value from FormData ('' when missing). */
export function str(fd, name) {
  const v = fd.get(name);
  return typeof v === 'string' ? v : '';
}

// ---------- Small shared pieces ----------

export function userLink(user) {
  if (!user || !UUID_RE.test(String(user.id))) return el('span', { class: 'muted' }, 'unknown');
  return el('a', { href: `#/users/${user.id}` }, user.username);
}

export function visibilityBadge(visibility) {
  return visibility === 'public' ? badge('public', 'public') : badge('private', 'private');
}

export function emptyState(text) {
  return el('p', { class: 'empty' }, text);
}

/** Full-view error (e.g. 403 on a resource). */
export function viewError(view, err) {
  clear(view);
  const box = errorBox();
  showError(box, err);
  view.append(el('div', { class: 'card' }, box, el('p', {}, el('a', { href: '#/projects' }, '← Back to projects'))));
}
