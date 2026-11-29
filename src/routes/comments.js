'use strict';

const express = require('express');
const comments = require('../models/commentModel');
const access = require('../services/access');
const { toCommentDto } = require('../services/resourceDto');
const { requireAuth } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { loadResource } = require('../middleware/loadResource');
const { commentUpdateSchema } = require('../validation/commentSchemas');

function createCommentsRouter() {
  const router = express.Router();
  router.use(requireAuth);

  // Author only, and only while the project is public.
  router.patch(
    '/:id',
    ...loadResource('id', comments.findById, access.canEditComment),
    validateBody(commentUpdateSchema),
    (req, res) => {
      const updated = comments.update(req.resource.id, { body: req.body.body });
      res.json({ comment: toCommentDto(updated) });
    }
  );

  // Author or admin, and only while the project is public.
  router.delete('/:id', ...loadResource('id', comments.findById, access.canDeleteComment), (req, res) => {
    comments.remove(req.resource.id);
    res.status(204).end();
  });

  return router;
}

module.exports = { createCommentsRouter };
