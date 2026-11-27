'use strict';

const { unauthorized, forbidden } = require('../utils/httpError');
const { isAdmin } = require('../services/access');

/** 401 when there is no valid session. */
function requireAuth(req, res, next) {
  if (!req.user || !req.session) return next(unauthorized());
  return next();
}

/** 401 when logged out, 403 when logged in but not an admin. Role comes from the DB per request. */
function requireAdmin(req, res, next) {
  if (!req.user || !req.session) return next(unauthorized());
  if (!isAdmin(req.user)) return next(forbidden());
  return next();
}

module.exports = { requireAuth, requireAdmin };
