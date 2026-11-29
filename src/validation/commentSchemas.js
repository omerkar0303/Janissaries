'use strict';

const { z, paginationShape } = require('./common');

// Body must contain something other than whitespace. author_id / task_id are never accepted.
const commentBody = z
  .string()
  .max(2000)
  .regex(/^[^\x00-\x08\x0B\x0C\x0E-\x1F\x7F]*$/, { message: 'Control characters are not allowed' })
  .refine((s) => s.trim().length > 0, { message: 'Comment cannot be empty' });

const commentCreateSchema = z.strictObject({ body: commentBody });
const commentUpdateSchema = z.strictObject({ body: commentBody });
const commentListQuerySchema = z.strictObject({ ...paginationShape });

module.exports = { commentCreateSchema, commentUpdateSchema, commentListQuerySchema };
