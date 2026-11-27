'use strict';

const config = require('../config');
const sessions = require('../models/sessionModel');
const { readTokenCookie } = require('../utils/cookies');
const { hashToken, clearSessionCookie } = require('../services/session');

/**
 * Resolves the session cookie to req.session / req.user. Never rejects by itself:
 * requireAuth decides whether a route needs a user. Expired sessions are deleted,
 * and disabled users are treated as logged out.
 */
function loadSession(req, res, next) {
  req.session = null;
  req.user = null;

  const hasCookie = typeof req.headers.cookie === 'string' &&
    req.headers.cookie.includes(`${config.sessionCookieName}=`);
  const token = readTokenCookie(req, config.sessionCookieName);
  if (!token) {
    if (hasCookie) clearSessionCookie(res); // malformed cookie: drop it
    return next();
  }

  const row = sessions.findWithUserByTokenHash(hashToken(token));
  if (!row) {
    clearSessionCookie(res);
    return next();
  }
  if (row.expires_at <= Date.now() || row.is_disabled === 1) {
    sessions.deleteById(row.session_id);
    clearSessionCookie(res);
    return next();
  }

  req.session = { id: row.session_id, csrfToken: row.csrf_token, expiresAt: row.expires_at };
  req.user = { id: row.user_id, username: row.username, role: row.role };
  return next();
}

module.exports = { loadSession };
