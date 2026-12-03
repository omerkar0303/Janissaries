// The only place the frontend talks to the server.
// - Session: HttpOnly cookie sent automatically (credentials: 'same-origin').
// - CSRF: X-CSRF-Token header from memory on every state-changing request.
// - Errors: turned into ApiError with safe, fixed messages (rendered later via textContent).

import { getCsrfToken, setCsrfToken, clearSession } from './session.js';

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export class ApiError extends Error {
  constructor(status, message, details = [], retryAfter = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

let unauthorizedHandler = null;

/** Called once by app.js: what to do when the server says the session is gone (401). */
export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

function messageFor(status, serverMessage, retryAfter) {
  switch (status) {
    case 400:
      return serverMessage || 'The request was invalid.';
    case 401:
      return 'Your session has expired. Please log in again.';
    case 403:
      return 'Not found, or you do not have access to it.';
    case 404:
      return 'Not found.';
    case 409:
      return serverMessage || 'The request conflicts with the current state.';
    case 413:
      return 'File too large (maximum 5 MB).';
    case 415:
      return 'Unsupported file or content type.';
    case 429: {
      const seconds = Number.parseInt(retryAfter, 10);
      return Number.isFinite(seconds) && seconds > 0
        ? `Too many attempts. Please try again in ${seconds} seconds.`
        : 'Too many attempts. Please try again later.';
    }
    default:
      return status >= 500
        ? 'Something went wrong on the server. Please try again.'
        : serverMessage || 'The request failed.';
  }
}

function buildUrl(path, query) {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

async function send(path, { method, body, form, query }) {
  const headers = { Accept: 'application/json' };
  const init = { method, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error' };

  if (STATE_CHANGING.has(method)) {
    const token = getCsrfToken();
    if (token) headers['X-CSRF-Token'] = token;
  }
  if (form) {
    // FormData: do NOT set Content-Type, the browser adds the multipart boundary itself.
    init.body = form;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(buildUrl(path, query), init);
  } catch {
    throw new ApiError(0, 'Network error. Check your connection and try again.');
  }

  let data = null;
  const type = res.headers.get('content-type') || '';
  if (res.status !== 204 && type.includes('application/json')) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }
  return { res, data };
}

/**
 * api('/api/projects', { method: 'POST', body: {...} })
 * Options: method, body (JSON), form (FormData), query (object), skipAuthRedirect.
 */
export async function api(path, options = {}) {
  const opts = { method: 'GET', ...options };
  let { res, data } = await send(path, opts);

  // Stale CSRF token (e.g. the user logged in again in another tab): refresh it once and retry.
  if (res.status === 403 && STATE_CHANGING.has(opts.method) && data && data.error === 'Invalid CSRF token') {
    const me = await send('/api/auth/me', { method: 'GET' });
    if (me.res.ok && me.data && typeof me.data.csrfToken === 'string') {
      setCsrfToken(me.data.csrfToken);
      ({ res, data } = await send(path, opts));
    }
  }

  if (res.ok) return res.status === 204 ? null : data;

  const serverMessage = data && typeof data.error === 'string' ? data.error : null;
  const details = data && Array.isArray(data.details) ? data.details : [];
  const retryAfter = res.headers.get('retry-after');
  const error = new ApiError(res.status, messageFor(res.status, serverMessage, retryAfter), details, retryAfter);

  if (res.status === 401 && !opts.skipAuthRedirect) {
    clearSession();
    if (unauthorizedHandler) unauthorizedHandler();
  }
  throw error;
}
