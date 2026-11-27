'use strict';

// Creates demo accounts (one admin, two users). Idempotent: existing usernames are skipped.
// The password comes from SEED_PASSWORD in .env — nothing is hardcoded.

const bcrypt = require('bcryptjs');
const config = require('../config');
const { getDb, closeDb } = require('./index');
const users = require('../models/userModel');

const PLACEHOLDER = 'change-me-seed-password';

async function main() {
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 12 || password === PLACEHOLDER) {
    throw new Error('[seed] SEED_PASSWORD must be set to a real value of at least 12 characters');
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('[seed] SEED_PASSWORD must be at most 72 bytes');
  }

  getDb();
  const accounts = [
    { username: 'admin', email: 'admin@example.test', role: 'admin' },
    { username: 'alice', email: 'alice@example.test', role: 'user' },
    { username: 'bob', email: 'bob@example.test', role: 'user' },
  ];

  for (const acc of accounts) {
    if (users.findAuthByUsername(acc.username)) {
      console.log(`[seed] ${acc.username} already exists, skipping`);
      continue;
    }
    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    users.create({ ...acc, passwordHash });
    console.log(`[seed] created ${acc.role} ${acc.username}`);
  }
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(closeDb);
