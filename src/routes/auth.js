'use strict';

const express = require('express');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');
const users = require('../models/userModel');
const sessions = require('../models/sessionModel');
const { startSession, endSession } = require('../services/session');
const { toSelfDto } = require('../services/userDto');
const { requireAuth } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { registerSchema, loginSchema } = require('../validation/authSchemas');
const { HttpError, badRequest } = require('../utils/httpError');

// Generic messages: never reveal whether a username/email exists.
const LOGIN_FAILED = 'Invalid username or password';
const REGISTER_FAILED = 'Registration could not be completed';

// Compared against when the user does not exist, so timing does not reveal account existence.
let dummyHash = null;
function getDummyHash() {
  if (!dummyHash) dummyHash = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), config.bcryptRounds);
  return dummyHash;
}

function createAuthRouter({ loginLimiter, registerLimiter }) {
  const router = express.Router();

  router.post('/register', registerLimiter, validateBody(registerSchema), async (req, res) => {
    const { username, email, password } = req.body;
    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

    let user;
    try {
      user = users.create({ username, email, passwordHash }); // role is always 'user'
    } catch (err) {
      if (users.isUniqueViolation(err)) throw badRequest(REGISTER_FAILED);
      throw err;
    }

    if (req.session) sessions.deleteById(req.session.id); // rotate any previous session
    const { csrfToken } = startSession(res, user.id);
    res.status(201).json({ user: toSelfDto(user), csrfToken });
  });

  router.post('/login', loginLimiter, validateBody(loginSchema), async (req, res) => {
    const { username, password } = req.body;
    const record = users.findAuthByUsername(username);

    const hash = record ? record.password_hash : getDummyHash();
    const passwordOk = await bcrypt.compare(password, hash);
    if (!record || !passwordOk || record.is_disabled === 1) {
      throw new HttpError(401, LOGIN_FAILED);
    }

    if (req.session) sessions.deleteById(req.session.id); // new token on every login
    const { csrfToken } = startSession(res, record.id);
    res.json({ user: toSelfDto(users.findById(record.id)), csrfToken });
  });

  router.post('/logout', requireAuth, (req, res) => {
    endSession(res, req.session.id);
    res.status(204).end();
  });

  // Lets the frontend restore state (and its CSRF token) after a page refresh.
  router.get('/me', requireAuth, (req, res) => {
    const user = users.findById(req.user.id);
    res.json({ user: toSelfDto(user), csrfToken: req.session.csrfToken });
  });

  return router;
}

module.exports = { createAuthRouter, LOGIN_FAILED, REGISTER_FAILED };
