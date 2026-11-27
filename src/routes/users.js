'use strict';

const express = require('express');
const users = require('../models/userModel');
const access = require('../services/access');
const { toPublicProfileDto, toPrivateProfileDto, toSelfDto } = require('../services/userDto');
const { requireAuth } = require('../middleware/auth');
const { validateBody, validateUuidParam } = require('../middleware/validate');
const { profileUpdateSchema } = require('../validation/userSchemas');
const { forbidden } = require('../utils/httpError');

function createUsersRouter() {
  const router = express.Router();
  router.use(requireAuth);

  // Public profile. Nonexistent users get 403, same as forbidden.
  router.get('/:id', validateUuidParam('id'), (req, res) => {
    const target = users.findById(req.params.id);
    if (!access.canViewPublicProfile(req.user, target)) throw forbidden();
    res.json({ profile: toPublicProfileDto(target) });
  });

  // Private fields: owner or admin only.
  router.get('/:id/private', validateUuidParam('id'), (req, res) => {
    const target = users.findById(req.params.id);
    if (!access.canViewPrivateProfile(req.user, target)) throw forbidden();
    res.json({ profile: toPrivateProfileDto(target) });
  });

  // Edit own profile only. Access check runs before body validation so a forbidden
  // request never learns anything from validation errors.
  router.patch('/:id', validateUuidParam('id'), (req, res, next) => {
    const target = users.findById(req.params.id);
    if (!access.canEditProfile(req.user, target)) return next(forbidden());
    req.target = target;
    return next();
  }, validateBody(profileUpdateSchema), (req, res) => {
    const current = req.target;
    const pick = (key) => (key in req.body ? req.body[key] : current[key]);
    const updated = users.updateProfile(current.id, {
      bio: pick('bio'),
      private_bio: pick('private_bio'),
      phone: pick('phone'),
    });
    res.json({ user: toSelfDto(updated) });
  });

  return router;
}

module.exports = { createUsersRouter };
