'use strict';

const express = require('express');
const users = require('../models/userModel');
const sessions = require('../models/sessionModel');
const access = require('../services/access');
const { toAdminUserDto } = require('../services/userDto');
const { requireAdmin } = require('../middleware/auth');
const { validateBody, validateUuidParam } = require('../middleware/validate');
const { adminUserUpdateSchema } = require('../validation/userSchemas');
const { forbidden } = require('../utils/httpError');

function createAdminRouter() {
  const router = express.Router();
  router.use(requireAdmin); // server-side: role read from the DB on every request

  router.get('/users', (req, res) => {
    res.json({ users: users.listAll().map(toAdminUserDto) });
  });

  router.patch('/users/:id', validateUuidParam('id'), validateBody(adminUserUpdateSchema), (req, res) => {
    const target = users.findById(req.params.id);
    if (!access.canManageUser(req.user, target)) throw forbidden();

    const updated = users.setDisabled(target.id, req.body.is_disabled);
    if (req.body.is_disabled) sessions.deleteAllForUser(target.id); // kick them out immediately
    res.json({ user: toAdminUserDto(updated) });
  });

  return router;
}

module.exports = { createAdminRouter };
