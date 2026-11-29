'use strict';

const crypto = require('node:crypto');
const { getDb } = require('../db');
const { containsPattern, orderBy } = require('../utils/sql');

// Explicit columns; the owner's username is joined for the DTO (no other user fields).
const SELECT_PROJECT = `
  SELECT p.id, p.owner_id, p.name, p.description, p.visibility, p.created_at, p.updated_at,
         u.username AS owner_username
  FROM projects p
  JOIN users u ON u.id = p.owner_id`;

// Constant map: client sort key -> SQL column. Nothing else can reach ORDER BY.
const SORT_COLUMNS = {
  created_at: 'p.created_at',
  updated_at: 'p.updated_at',
  name: 'p.name COLLATE NOCASE',
};

function stmt(sql) {
  return getDb().prepare(sql);
}

function findById(id) {
  return stmt(`${SELECT_PROJECT} WHERE p.id = ?`).get(id) || null;
}

function create({ ownerId, name, description = '', visibility = 'private' }) {
  const id = crypto.randomUUID();
  stmt('INSERT INTO projects (id, owner_id, name, description, visibility) VALUES (?, ?, ?, ?, ?)').run(
    id,
    ownerId,
    name,
    description,
    visibility
  );
  return findById(id);
}

/** Full replacement of the editable fields (fixed SQL, no dynamic columns). */
function update(id, { name, description, visibility }) {
  stmt(
    `UPDATE projects SET name = ?, description = ?, visibility = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  ).run(name, description, visibility, id);
  return findById(id);
}

/** Tasks, comments and attachment rows go with it via ON DELETE CASCADE. */
function remove(id) {
  stmt('DELETE FROM projects WHERE id = ?').run(id);
}

/**
 * Projects the actor may view: public ones, their own, or all for admins.
 * The visibility rule is part of the SQL so unauthorized rows are never loaded.
 */
function listVisible(actor, isAdmin, { visibility, mine, q, sort, order, limit, offset }) {
  const where = ["(p.visibility = 'public' OR p.owner_id = ? OR ? = 1)"];
  const params = [actor.id, isAdmin ? 1 : 0];

  if (visibility) {
    where.push('p.visibility = ?');
    params.push(visibility);
  }
  if (mine) {
    where.push('p.owner_id = ?');
    params.push(actor.id);
  }
  if (q) {
    where.push("(p.name LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\')");
    params.push(containsPattern(q), containsPattern(q));
  }

  const sql = `${SELECT_PROJECT}
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderBy(SORT_COLUMNS, sort, order, 'created_at')}, p.id
    LIMIT ? OFFSET ?`;
  params.push(limit, offset);
  return stmt(sql).all(...params);
}

module.exports = { findById, create, update, remove, listVisible };
