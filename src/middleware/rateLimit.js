'use strict';

const { rateLimit } = require('express-rate-limit');
const config = require('../config');

const MESSAGE = 'Too many attempts. Please try again later.';

/**
 * Limits are keyed by client IP only (default key generator, IPv6-subnet aware).
 * `trust proxy` is off, so the IP is the TCP peer. See SECURITY.md for the limitations.
 */
function buildLimiter({ windowMs, max }, extra = {}) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler(req, res) {
      res.status(429).json({ error: MESSAGE });
    },
    ...extra,
  });
}

/** Created per app instance so each test app gets a fresh in-memory store. */
function createRateLimiters(overrides = {}) {
  const login = { ...config.rateLimits.login, ...(overrides.login || {}) };
  const register = { ...config.rateLimits.register, ...(overrides.register || {}) };
  return {
    // Only failed logins (status >= 400) count toward the limit.
    loginLimiter: buildLimiter(login, { skipSuccessfulRequests: true }),
    registerLimiter: buildLimiter(register),
  };
}

module.exports = { createRateLimiters, RATE_LIMIT_MESSAGE: MESSAGE };
