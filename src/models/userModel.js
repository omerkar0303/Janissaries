'use strict';

const crypto = require('node:crypto');
const { getDb } = require('../db');

// Explicit column lists: password_hash is only ever selected by findAuthByUsername.
const PROFILE_COLS =
  'id, username, email, role, phone, bio, private_bio, is_disabled, created_at, updated_at';

function stmt(sql) {
  return getDb().prepare(sql);
}

function create({ username, email, passwordHash, role = 'user' }) {
  const id = crypto.randomUUID();
  stmt('INSERT INTO users (id, username, email, password_hash, role) VALUES (?, ?, ?, ?, ?)').run(
    id,
    username,
    email,
    passwordHash,
    role
  );
  return findById(id);
}

function findById(id) {
  return stmt(`SELECT ${PROFILE_COLS} FROM users WHERE id = ?`).get(id) || null;
}

/** Only used by login: the one place the hash leaves the DB, and it never reaches a DTO. */
function findAuthByUsername(username) {
  return (
    stmt('SELECT id, password_hash, is_disabled FROM users WHERE username = ?').get(username) ||
    null
  );
}

/** Full replacement of the editable profile fields (fixed SQL, no dynamic columns). */
function updateProfile(id, { bio, private_bio, phone }) {
  stmt(
    `UPDATE users SET bio = ?, private_bio = ?, phone = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  ).run(bio, private_bio, phone, id);
  return findById(id);
}

function setDisabled(id, disabled) {
  stmt(
    `UPDATE users SET is_disabled = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  ).run(disabled ? 1 : 0, id);
  return findById(id);
}

function listAll(limit = 500) {
  return stmt(`SELECT ${PROFILE_COLS} FROM users ORDER BY created_at ASC LIMIT ?`).all(limit);
}

function isUniqueViolation(err) {
  return Boolean(err && err.code === 'SQLITE_CONSTRAINT_UNIQUE');
}

module.exports = {
  create,
  findById,
  findAuthByUsername,
  updateProfile,
  setDisabled,
  listAll,
  isUniqueViolation,
};
