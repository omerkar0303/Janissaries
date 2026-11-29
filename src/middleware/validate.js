'use strict';

const { badRequest, forbidden } = require('../utils/httpError');
const { uuidSchema } = require('../validation/common');

// Fixed client messages per zod issue code. zod's own messages can contain user input
// (e.g. unknown key names), so they are never forwarded — except our own `custom` messages.
const CODE_MESSAGES = {
  invalid_type: 'Invalid type',
  too_small: 'Too short',
  too_big: 'Too long',
  invalid_format: 'Invalid format',
  invalid_value: 'Invalid value',
  unrecognized_keys: 'Unknown fields are not allowed',
};

function toSafeDetails(issues) {
  const seen = new Set();
  const details = [];
  for (const issue of issues) {
    // Paths only ever contain schema-defined field names (strict objects), never user keys.
    const field = issue.code === 'unrecognized_keys' ? null : issue.path.join('.') || null;
    const message =
      issue.code === 'custom' ? issue.message : CODE_MESSAGES[issue.code] || 'Invalid value';
    const key = `${field}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    details.push({ field, message });
  }
  return details;
}

/** Validates req.body against a strict zod schema and replaces it with the parsed value. */
function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return next(badRequest('Invalid request', toSafeDetails(result.error.issues)));
    }
    req.body = result.data;
    return next();
  };
}

/**
 * Validates the query string against a strict zod schema. The parsed value goes to
 * req.validQuery (Express 5's req.query is a read-only getter).
 */
function validateQuery(schema) {
  return (req, res, next) => {
    const result = schema.safeParse({ ...req.query });
    if (!result.success) {
      return next(badRequest('Invalid query', toSafeDetails(result.error.issues)));
    }
    req.validQuery = result.data;
    return next();
  };
}

/** Malformed IDs get the same 403 as forbidden/nonexistent resources. */
function validateUuidParam(name) {
  return (req, res, next) => {
    if (!uuidSchema.safeParse(req.params[name]).success) return next(forbidden());
    return next();
  };
}

module.exports = { validateBody, validateQuery, validateUuidParam, toSafeDetails };
