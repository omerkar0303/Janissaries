'use strict';

const { forbidden } = require('../utils/httpError');
const { validateUuidParam } = require('./validate');

/**
 * Validates the :param as a UUID, loads the resource, and runs the access check.
 * Malformed ID, nonexistent resource, and forbidden resource all produce the same 403,
 * so a response never reveals whether something exists. Runs before body/query
 * validation so a forbidden caller learns nothing from validation errors.
 * The loaded row is placed on req.resource.
 */
function loadResource(param, loader, check) {
  const uuidCheck = validateUuidParam(param);
  const load = (req, res, next) => {
    const resource = loader(req.params[param]);
    if (!check(req.user, resource)) return next(forbidden());
    req.resource = resource;
    return next();
  };
  return [uuidCheck, load];
}

module.exports = { loadResource };
