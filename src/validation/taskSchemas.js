'use strict';

const { z, paginationShape, sortOrder, searchTerm, singleLine, multiLine } = require('./common');

const TASK_STATUSES = ['todo', 'doing', 'done'];
const status = z.enum(TASK_STATUSES);
const priority = z.enum(['low', 'medium', 'high']);

/** YYYY-MM-DD that is a real calendar date. */
const dueDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, { message: 'Invalid date' })
  .nullable();

const position = z.number().int().min(0).max(1_000_000);

// project_id / created_by / id are never accepted: tasks cannot be moved or re-attributed.
const taskCreateSchema = z.strictObject({
  title: singleLine(1, 200),
  description: multiLine(0, 5000).optional(),
  status: status.optional(),
  priority: priority.optional(),
  due_date: dueDate.optional(),
  position: position.optional(),
});

const taskUpdateSchema = z
  .strictObject({
    title: singleLine(1, 200).optional(),
    description: multiLine(0, 5000).optional(),
    status: status.optional(),
    priority: priority.optional(),
    due_date: dueDate.optional(),
    position: position.optional(),
  })
  .refine((o) => Object.keys(o).length > 0, { message: 'No fields to update' });

const taskListQuerySchema = z.strictObject({
  status: status.optional(),
  priority: priority.optional(),
  q: searchTerm.optional(),
  sort: z.enum(['position', 'created_at', 'due_date', 'priority', 'title']).optional(),
  order: sortOrder,
  ...paginationShape,
});

module.exports = { TASK_STATUSES, taskCreateSchema, taskUpdateSchema, taskListQuerySchema };
