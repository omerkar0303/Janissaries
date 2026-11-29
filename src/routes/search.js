'use strict';

const express = require('express');
const searchModel = require('../models/searchModel');
const access = require('../services/access');
const { toProjectDto, toTaskDto } = require('../services/resourceDto');
const { requireAuth } = require('../middleware/auth');
const { validateQuery } = require('../middleware/validate');
const { searchQuerySchema } = require('../validation/searchSchemas');

/** F7: search projects and tasks the caller is allowed to view. */
function createSearchRouter() {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/', validateQuery(searchQuerySchema), (req, res) => {
    const { q, limit } = req.validQuery;
    const result = searchModel.search(req.user, access.isAdmin(req.user), q, limit);
    res.json({
      projects: result.projects.map(toProjectDto),
      tasks: result.tasks.map(toTaskDto),
    });
  });

  return router;
}

module.exports = { createSearchRouter };
