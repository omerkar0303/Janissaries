'use strict';

const express = require('express');
const projects = require('../models/projectModel');
const tasks = require('../models/taskModel');
const access = require('../services/access');
const { toProjectDto, toTaskDto } = require('../services/resourceDto');
const { requireAuth } = require('../middleware/auth');
const { validateBody, validateQuery } = require('../middleware/validate');
const { loadResource } = require('../middleware/loadResource');
const { projectCreateSchema, projectUpdateSchema, projectListQuerySchema } = require('../validation/projectSchemas');
const { taskCreateSchema, taskListQuerySchema } = require('../validation/taskSchemas');
const attachments = require('../models/attachmentModel');
const storage = require('../services/attachmentStorage');
const { getDb } = require('../db');

function createProjectsRouter() {
  const router = express.Router();
  router.use(requireAuth);

  // Only projects the caller may view (visibility rule is in the SQL).
  router.get('/', validateQuery(projectListQuerySchema), (req, res) => {
    const rows = projects.listVisible(req.user, access.isAdmin(req.user), req.validQuery);
    res.json({ projects: rows.map(toProjectDto) });
  });

  // owner_id always comes from the session, never from the body.
  router.post('/', validateBody(projectCreateSchema), (req, res) => {
    const created = projects.create({ ownerId: req.user.id, ...req.body });
    res.status(201).json({ project: toProjectDto(created) });
  });

  router.get('/:id', ...loadResource('id', projects.findById, access.canViewProject), (req, res) => {
    res.json({ project: toProjectDto(req.resource) });
  });

  router.patch(
    '/:id',
    ...loadResource('id', projects.findById, access.canEditProject),
    validateBody(projectUpdateSchema),
    (req, res) => {
      const current = req.resource;
      const pick = (key) => (key in req.body ? req.body[key] : current[key]);
      const updated = projects.update(current.id, {
        name: pick('name'),
        description: pick('description'),
        visibility: pick('visibility'),
      });
      res.json({ project: toProjectDto(updated) });
    }
  );

  router.delete('/:id', ...loadResource('id', projects.findById, access.canDeleteProject), (req, res) => {
    // Collect file names, then delete the project (tasks + attachment rows cascade), then the files.
    const storedNames = getDb().transaction(() => {
      const names = attachments.storedNamesByProject(req.resource.id);
      projects.remove(req.resource.id);
      return names;
    })();
    storage.removeAllQuietly(storedNames);
    res.status(204).end();
  });

  // ---------- Tasks inside a project ----------

  router.get(
    '/:projectId/tasks',
    ...loadResource('projectId', projects.findById, access.canViewProject),
    validateQuery(taskListQuerySchema),
    (req, res) => {
      const rows = tasks.listByProject(req.resource.id, req.validQuery);
      res.json({ tasks: rows.map(toTaskDto) });
    }
  );

  router.post(
    '/:projectId/tasks',
    ...loadResource('projectId', projects.findById, access.canCreateTask),
    validateBody(taskCreateSchema),
    (req, res) => {
      const { due_date: dueDate, ...rest } = req.body;
      const created = tasks.create({
        ...rest,
        dueDate: dueDate ?? null,
        projectId: req.resource.id,
        createdBy: req.user.id,
      });
      res.status(201).json({ task: toTaskDto(created) });
    }
  );

  return router;
}

module.exports = { createProjectsRouter };
