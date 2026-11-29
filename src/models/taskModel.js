'use strict';

const crypto = require('node:crypto');
const { getDb } = require('../db');
const { containsPattern, orderBy } = require('../utils/sql');

// Includes the parent project's owner/visibility so access checks need no second query.
const SELECT_TASK = `
  SELECT t.id, t.project_id, t.created_by, t.title, t.description, t.status, t.priority,
         t.due_date, t.position, t.created_at, t.updated_at,
         u.username AS created_by_username,
         p.owner_id AS project_owner_id, p.visibility AS project_visibility
  FROM tasks t
  JOIN projects p ON p.id = t.project_id
  LEFT JOIN users u ON u.id = t.created_by`;

const SORT_COLUMNS = {
  position: 't.position',
  created_at: 't.created_at',
  due_date: 't.due_date',
  priority: "CASE t.priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END",
  title: 't.title COLLATE NOCASE',
};

function stmt(sql) {
  return getDb().prepare(sql);
}

function findById(id) {
  return stmt(`${SELECT_TASK} WHERE t.id = ?`).get(id) || null;
}

function create({ projectId, createdBy, title, description = '', status = 'todo', priority = 'medium', dueDate = null, position = 0 }) {
  const id = crypto.randomUUID();
  stmt(
    `INSERT INTO tasks (id, project_id, created_by, title, description, status, priority, due_date, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, projectId, createdBy, title, description, status, priority, dueDate, position);
  return findById(id);
}

/** Full replacement of the editable fields. project_id / created_by are never changed. */
function update(id, { title, description, status, priority, due_date, position }) {
  stmt(
    `UPDATE tasks SET title = ?, description = ?, status = ?, priority = ?, due_date = ?, position = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  ).run(title, description, status, priority, due_date, position, id);
  return findById(id);
}

function remove(id) {
  stmt('DELETE FROM tasks WHERE id = ?').run(id);
}

/** Tasks of one project (the caller has already been authorized for that project). */
function listByProject(projectId, { status, priority, q, sort, order, limit, offset }) {
  const where = ['t.project_id = ?'];
  const params = [projectId];

  if (status) {
    where.push('t.status = ?');
    params.push(status);
  }
  if (priority) {
    where.push('t.priority = ?');
    params.push(priority);
  }
  if (q) {
    where.push("(t.title LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\')");
    params.push(containsPattern(q), containsPattern(q));
  }

  const defaultOrder = sort ? order : 'asc';
  const sql = `${SELECT_TASK}
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderBy(SORT_COLUMNS, sort, defaultOrder, 'position')}, t.created_at, t.id
    LIMIT ? OFFSET ?`;
  params.push(limit, offset);
  return stmt(sql).all(...params);
}

module.exports = { findById, create, update, remove, listByProject };
