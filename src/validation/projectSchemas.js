'use strict';

const { z, paginationShape, sortOrder, searchTerm, singleLine, multiLine } = require('./common');

const visibility = z.enum(['private', 'public']);

// id / owner_id / created_at are never accepted: strictObject rejects unknown keys.
const projectCreateSchema = z.strictObject({
  name: singleLine(1, 100),
  description: multiLine(0, 2000).optional(),
  visibility: visibility.optional(),
});

const projectUpdateSchema = z
  .strictObject({
    name: singleLine(1, 100).optional(),
    description: multiLine(0, 2000).optional(),
    visibility: visibility.optional(),
  })
  .refine((o) => Object.keys(o).length > 0, { message: 'No fields to update' });

const projectListQuerySchema = z.strictObject({
  visibility: visibility.optional(),
  mine: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  q: searchTerm.optional(),
  sort: z.enum(['created_at', 'updated_at', 'name']).optional(),
  order: sortOrder,
  ...paginationShape,
});

module.exports = { projectCreateSchema, projectUpdateSchema, projectListQuerySchema };
