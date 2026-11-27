'use strict';

const crypto = require('node:crypto');
const { getDb } = require('../db');

function stmt(sql) {
  return getDb().prepare(sql);
}

function create({ tokenHash, userId, csrfToken, expiresAt }) {
  const id = crypto.randomUUID();
  stmt(
    'INSERT INTO sessions (id, token_hash, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, tokenHash, userId, csrfToken, expiresAt);
  return id;
}

/** Session joined with the current user row: role/disabled state always come fresh from the DB. */
function findWithUserByTokenHash(tokenHash) {
  return (
    stmt(
      `SELECT s.id AS session_id, s.csrf_token, s.expires_at,
              u.id AS user_id, u.username, u.role, u.is_disabled
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    ).get(tokenHash) || null
  );
}

function deleteById(id) {
  stmt('DELETE FROM sessions WHERE id = ?').run(id);
}

function deleteAllForUser(userId) {
  stmt('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

function deleteExpired(now = Date.now()) {
  stmt('DELETE FROM sessions WHERE expires_at <= ?').run(now);
}

module.exports = { create, findWithUserByTokenHash, deleteById, deleteAllForUser, deleteExpired };
