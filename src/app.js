'use strict';

const express = require('express');
const config = require('./config');
const { getDb } = require('./db');
const { securityHeaders, extraHeaders, noStore } = require('./middleware/security');
const { errorHandler, apiNotFound, pageNotFound } = require('./middleware/errorHandler');
const { loadSession } = require('./middleware/session');
const { requireJsonBody, checkOrigin, csrfProtection } = require('./middleware/csrf');
const { createRateLimiters } = require('./middleware/rateLimit');
const { createAuthRouter } = require('./routes/auth');
const { createUsersRouter } = require('./routes/users');
const { createAdminRouter } = require('./routes/admin');
const { createProjectsRouter } = require('./routes/projects');
const { createTasksRouter } = require('./routes/tasks');
const { createCommentsRouter } = require('./routes/comments');
const { createSearchRouter } = require('./routes/search');
const { createAttachmentsRouter } = require('./routes/attachments');
const { ensureUploadDir } = require('./services/attachmentStorage');

/**
 * @param {object} [options]
 * @param {object} [options.rateLimits] per-instance overrides ({ login, register }), used by tests.
 */
function createApp(options = {}) {
  // Open the DB (and apply schema) at startup so misconfiguration fails fast.
  getDb();
  ensureUploadDir();

  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.set('query parser', 'simple'); // no nested objects from ?a[b]=c
  app.set('json escape', true); // escape <, >, & in JSON output as < etc.

  app.use(securityHeaders());
  app.use(extraHeaders);

  // ---------- API ----------
  const api = express.Router();
  api.use(noStore);
  api.use(checkOrigin); // cross-origin state-changing requests => 403
  api.use(requireJsonBody); // state-changing bodies must be JSON => 415 otherwise
  api.use(express.json({ limit: '100kb', strict: true, type: 'application/json' }));
  api.use(loadSession); // sets req.session / req.user from the cookie
  api.use(csrfProtection); // X-CSRF-Token required for state-changing requests with a session

  api.get('/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  const limiters = createRateLimiters(options.rateLimits);
  api.use('/auth', createAuthRouter(limiters));
  api.use('/users', createUsersRouter());
  api.use('/admin', createAdminRouter());

  api.use('/projects', createProjectsRouter());
  api.use('/tasks', createTasksRouter());
  api.use('/comments', createCommentsRouter());
  api.use('/search', createSearchRouter());

  api.use('/attachments', createAttachmentsRouter());

  api.use(apiNotFound);
  app.use('/api', api);

  // ---------- Static frontend ----------
  app.use(
    express.static(config.publicDir, {
      dotfiles: 'deny',
      extensions: ['html'],
      index: 'index.html',
      redirect: false,
      setHeaders(res) {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  app.use(pageNotFound);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
