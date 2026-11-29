'use strict';

const express = require('express');
const tasks = require('../models/taskModel');
const comments = require('../models/commentModel');
const access = require('../services/access');
const { toTaskDto, toCommentDto } = require('../services/resourceDto');
const { requireAuth } = require('../middleware/auth');
const { validateBody, validateQuery } = require('../middleware/validate');
const { loadResource } = require('../middleware/loadResource');
const { taskUpdateSchema } = require('../validation/taskSchemas');
const { commentCreateSchema, commentListQuerySchema } = require('../validation/commentSchemas');

function createTasksRouter() {
  const router = express.Router();
  router.use(requireAuth);

  // Reading a task follows its project's visibility.
  router.get('/:id', ...loadResource('id', tasks.findById, access.canViewProject), (req, res) => {
    res.json({ task: toTaskDto(req.resource) });
  });

  router.patch(
    '/:id',
    ...loadResource('id', tasks.findById, access.canEditTask),
    validateBody(taskUpdateSchema),
    (req, res) => {
      const current = req.resource;
      const pick = (key) => (key in req.body ? req.body[key] : current[key]);
      const updated = tasks.update(current.id, {
        title: pick('title'),
        description: pick('description'),
        status: pick('status'),
        priority: pick('priority'),
        due_date: pick('due_date'),
        position: pick('position'),
      });
      res.json({ task: toTaskDto(updated) });
    }
  );

  router.delete('/:id', ...loadResource('id', tasks.findById, access.canDeleteTask), (req, res) => {
    tasks.remove(req.resource.id);
    res.status(204).end();
  });

  // ---------- Comments on a task (public projects only) ----------

  router.get(
    '/:taskId/comments',
    ...loadResource('taskId', tasks.findById, access.canReadComments),
    validateQuery(commentListQuerySchema),
    (req, res) => {
      const rows = comments.listByTask(req.resource.id, req.validQuery);
      res.json({ comments: rows.map(toCommentDto) });
    }
  );

  router.post(
    '/:taskId/comments',
    ...loadResource('taskId', tasks.findById, access.canComment),
    validateBody(commentCreateSchema),
    (req, res) => {
      const created = comments.create({ taskId: req.resource.id, authorId: req.user.id, body: req.body.body });
      res.status(201).json({ comment: toCommentDto(created) });
    }
  );

  return router;
}

module.exports = { createTasksRouter };
