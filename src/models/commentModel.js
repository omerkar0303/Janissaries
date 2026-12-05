'use strict';

const crypto = require('node:crypto');
const { getDb } = require('../db');

// Includes the parent project's owner/visibility so access checks need no second query.
const SELECT_COMMENT = `
  SELECT c.id, c.task_id, c.author_id, c.body, c.created_at, c.updated_at,
         u.username AS author_username,
         p.owner_id AS project_owner_id, p.visibility AS project_visibility
  FROM comments c
  JOIN users u ON u.id = c.author_id
  JOIN tasks t ON t.id = c.task_id
  JOIN projects p ON p.id = t.project_id`;

function stmt(sql) {
  return getDb().prepare(sql);
}

function findById(id) {
  return stmt(`${SELECT_COMMENT} WHERE c.id = ?`).get(id) || null;
}

function create({ taskId, authorId, body }) {
  const id = crypto.randomUUID();
  stmt('INSERT INTO comments (id, task_id, author_id, body) VALUES (?, ?, ?, ?)').run(id, taskId, authorId, body);
  return findById(id);
}

function update(id, { body }) {
  stmt(
    `UPDATE comments SET body = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  ).run(body, id);
  return findById(id);
}

function remove(id) {
  stmt('DELETE FROM comments WHERE id = ?').run(id);
}

function listByTask(taskId, { limit, offset }) {
  return stmt(`${SELECT_COMMENT} WHERE c.task_id = ? ORDER BY c.created_at ASC, c.rowid LIMIT ? OFFSET ?`).all(
    taskId,
    limit,
    offset
  );
}

module.exports = { findById, create, update, remove, listByTask };
