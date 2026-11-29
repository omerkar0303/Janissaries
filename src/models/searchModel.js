'use strict';

const { getDb } = require('../db');
const { containsPattern } = require('../utils/sql');

// F7 search. The authorization rule is inside the WHERE clause, so rows the caller may not
// view are never read from the DB: public projects, the caller's own projects, or all for admins.
const VISIBLE = "(p.visibility = 'public' OR p.owner_id = ? OR ? = 1)";

const SEARCH_PROJECTS = `
  SELECT p.id, p.owner_id, p.name, p.description, p.visibility, p.created_at, p.updated_at,
         u.username AS owner_username
  FROM projects p
  JOIN users u ON u.id = p.owner_id
  WHERE ${VISIBLE}
    AND (p.name LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\')
  ORDER BY p.updated_at DESC, p.id
  LIMIT ?`;

const SEARCH_TASKS = `
  SELECT t.id, t.project_id, t.created_by, t.title, t.description, t.status, t.priority,
         t.due_date, t.position, t.created_at, t.updated_at,
         u.username AS created_by_username
  FROM tasks t
  JOIN projects p ON p.id = t.project_id
  LEFT JOIN users u ON u.id = t.created_by
  WHERE ${VISIBLE}
    AND (t.title LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\')
  ORDER BY t.updated_at DESC, t.id
  LIMIT ?`;

function search(actor, isAdmin, q, limit) {
  const db = getDb();
  const pattern = containsPattern(q);
  const admin = isAdmin ? 1 : 0;
  return {
    projects: db.prepare(SEARCH_PROJECTS).all(actor.id, admin, pattern, pattern, limit),
    tasks: db.prepare(SEARCH_TASKS).all(actor.id, admin, pattern, pattern, limit),
  };
}

module.exports = { search };
