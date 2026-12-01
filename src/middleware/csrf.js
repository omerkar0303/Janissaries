'use strict';

const { forbidden, unsupportedMediaType } = require('../utils/httpError');
const { safeEqual } = require('../services/session');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Login/register run before a session exists, so they cannot carry a session-bound token.
// They are protected by the Origin check + JSON-only body + SameSite=Lax instead.
const TOKEN_EXEMPT_PATHS = new Set(['/auth/login', '/auth/register']);

function hasBody(req) {
  const len = req.headers['content-length'];
  return (len !== undefined && len !== '0') || req.headers['transfer-encoding'] !== undefined;
}

// The single route that accepts multipart: POST /api/tasks/<uuid>/attachments (path relative to /api).
const UPLOAD_PATH_RE = /^\/tasks\/[0-9a-fA-F-]{36}\/attachments$/;

function isUploadRequest(req) {
  return req.method === 'POST' && UPLOAD_PATH_RE.test(req.path);
}

/**
 * State-changing API requests must be JSON. A plain cross-site HTML form can only send
 * urlencoded/multipart/text bodies, and a cross-site fetch with JSON needs a CORS preflight
 * that this server never approves.
 * Exception: the upload route must be multipart/form-data (and only that). Because a
 * cross-site form CAN send multipart, that route relies on the Origin check and the
 * X-CSRF-Token header (which a form cannot set), both enforced before the body is parsed.
 */
function requireJsonBody(req, res, next) {
  if (isUploadRequest(req)) {
    if (!req.is('multipart/form-data')) {
      return next(unsupportedMediaType('Content-Type must be multipart/form-data'));
    }
    return next();
  }
  if (SAFE_METHODS.has(req.method) || !hasBody(req)) return next();
  if (!req.is('application/json')) return next(unsupportedMediaType());
  return next();
}

/** Rejects state-changing requests whose Origin (or Sec-Fetch-Site) says they came from elsewhere. */
function checkOrigin(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  if (req.headers['sec-fetch-site'] === 'cross-site') return next(forbidden());

  const origin = req.headers.origin;
  if (origin !== undefined) {
    const expected = `${req.protocol}://${req.get('host')}`;
    if (origin !== expected) return next(forbidden());
  }
  return next();
}

/**
 * Synchronizer-token CSRF check: every state-changing request made with a session must send
 * the session's token in X-CSRF-Token. The token lives only in the DB and in JSON responses
 * (never in a cookie), so a cross-site attacker cannot read or guess it.
 */
function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (!req.session) return next(); // no session => nothing to ride; requireAuth handles 401
  if (TOKEN_EXEMPT_PATHS.has(req.path)) return next();

  const sent = req.get('x-csrf-token');
  if (!safeEqual(sent, req.session.csrfToken)) return next(forbidden('Invalid CSRF token'));
  return next();
}

module.exports = { requireJsonBody, checkOrigin, csrfProtection };
