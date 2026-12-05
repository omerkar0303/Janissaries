'use strict';

const crypto = require('node:crypto');
const { getDb } = require('../db');

// Includes the parent project's owner/visibility so access checks need no second query.
// stored_name is selected for internal use only; the DTO never exposes it.
const SELECT_ATTACHMENT = `
  SELECT a.id, a.task_id, a.uploader_id, a.original_name, a.stored_name, a.mime_type,
         a.size_bytes, a.created_at,
         u.username AS uploader_username,
         p.owner_id AS project_owner_id, p.visibility AS project_visibility
  FROM attachments a
  JOIN users u ON u.id = a.uploader_id
  JOIN tasks t ON t.id = a.task_id
  JOIN projects p ON p.id = t.project_id`;

function stmt(sql) {
  return getDb().prepare(sql);
}

function findById(id) {
  return stmt(`${SELECT_ATTACHMENT} WHERE a.id = ?`).get(id) || null;
}

function listByTask(taskId, { limit, offset }) {
  return stmt(`${SELECT_ATTACHMENT} WHERE a.task_id = ? ORDER BY a.created_at ASC, a.rowid LIMIT ? OFFSET ?`).all(
    taskId,
    limit,
    offset
  );
}

function countByTask(taskId) {
  return stmt('SELECT COUNT(*) AS n FROM attachments WHERE task_id = ?').get(taskId).n;
}

/**
 * Inserts the row only if the task is still under the limit. The count check and the insert
 * are one statement, so two concurrent uploads cannot both slip past the limit.
 * Returns the created row, or null if the limit was reached.
 */
function createIfUnderLimit({ taskId, uploaderId, originalName, storedName, mimeType, sizeBytes }, maxPerTask) {
  const id = crypto.randomUUID();
  const info = stmt(
    `INSERT INTO attachments (id, task_id, uploader_id, original_name, stored_name, mime_type, size_bytes)
     SELECT ?, ?, ?, ?, ?, ?, ?
     WHERE (SELECT COUNT(*) FROM attachments WHERE task_id = ?) < ?`
  ).run(id, taskId, uploaderId, originalName, storedName, mimeType, sizeBytes, taskId, maxPerTask);
  return info.changes === 1 ? findById(id) : null;
}

function remove(id) {
  stmt('DELETE FROM attachments WHERE id = ?').run(id);
}

function storedNamesByTask(taskId) {
  return stmt('SELECT stored_name FROM attachments WHERE task_id = ?')
    .all(taskId)
    .map((r) => r.stored_name);
}

function storedNamesByProject(projectId) {
  return stmt(
    `SELECT a.stored_name FROM attachments a JOIN tasks t ON t.id = a.task_id WHERE t.project_id = ?`
  )
    .all(projectId)
    .map((r) => r.stored_name);
}

function allStoredNames() {
  return stmt('SELECT stored_name FROM attachments').all().map((r) => r.stored_name);
}

module.exports = {
  findById,
  listByTask,
  countByTask,
  createIfUnderLimit,
  remove,
  storedNamesByTask,
  storedNamesByProject,
  allStoredNames,
};
