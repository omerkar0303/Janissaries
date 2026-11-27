'use strict';

const crypto = require('node:crypto');
const config = require('../config');
const sessions = require('../models/sessionModel');

function randomToken() {
  return crypto.randomBytes(32).toString('base64url'); // 43 chars
}

/** Only this HMAC is stored, so a leaked DB cannot be replayed as cookies. */
function hashToken(token) {
  return crypto.createHmac('sha256', config.sessionSecret).update(token).digest('hex');
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    path: '/',
  };
}

/** Creates a brand-new session (always a new token => no session fixation). */
function startSession(res, userId) {
  sessions.deleteExpired();
  const token = randomToken();
  const csrfToken = randomToken();
  const expiresAt = Date.now() + config.sessionTtlMs;
  sessions.create({ tokenHash: hashToken(token), userId, csrfToken, expiresAt });
  res.cookie(config.sessionCookieName, token, { ...cookieOptions(), maxAge: config.sessionTtlMs });
  return { csrfToken, expiresAt };
}

function clearSessionCookie(res) {
  res.clearCookie(config.sessionCookieName, cookieOptions());
}

function endSession(res, sessionId) {
  if (sessionId) sessions.deleteById(sessionId);
  clearSessionCookie(res);
}

/** Constant-time comparison of two strings (false on any length/type mismatch). */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

module.exports = { hashToken, startSession, endSession, clearSessionCookie, safeEqual };
