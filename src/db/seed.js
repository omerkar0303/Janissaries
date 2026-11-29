'use strict';

// Creates demo accounts (one admin, two users) and a small demo board. Idempotent.
// The password comes from SEED_PASSWORD in .env — nothing is hardcoded.

const bcrypt = require('bcryptjs');
const config = require('../config');
const { getDb, closeDb } = require('./index');
const users = require('../models/userModel');
const projects = require('../models/projectModel');
const tasks = require('../models/taskModel');
const comments = require('../models/commentModel');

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

  seedDemoProjects();
}

/**
 * Minimal demo board: alice owns one public project (tasks + comments from alice and bob)
 * and one private project (visible only to alice and admins). Skipped if alice already
 * owns any project, so re-running the seed does not duplicate data.
 */
function seedDemoProjects() {
  const db = getDb();
  const alice = users.findAuthByUsername('alice');
  const bob = users.findAuthByUsername('bob');
  if (!alice || !bob) return;

  const existing = db.prepare('SELECT COUNT(*) AS n FROM projects WHERE owner_id = ?').get(alice.id).n;
  if (existing > 0) {
    console.log('[seed] demo projects already exist, skipping');
    return;
  }

  db.transaction(() => {
    const pub = projects.create({
      ownerId: alice.id,
      name: 'Website Relaunch',
      description: 'Public demo project: anyone logged in can view it and comment.',
      visibility: 'public',
    });
    const t1 = tasks.create({ projectId: pub.id, createdBy: alice.id, title: 'Design landing page', status: 'doing', priority: 'high', position: 0 });
    tasks.create({ projectId: pub.id, createdBy: alice.id, title: 'Write copy for About page', status: 'todo', priority: 'medium', position: 1 });
    tasks.create({ projectId: pub.id, createdBy: alice.id, title: 'Set up analytics', status: 'done', priority: 'low', position: 2 });
    comments.create({ taskId: t1.id, authorId: bob.id, body: 'Could we try a darker header?' });
    comments.create({ taskId: t1.id, authorId: alice.id, body: 'Good idea, I will add a variant.' });

    const priv = projects.create({
      ownerId: alice.id,
      name: 'Alice Private Notes',
      description: 'Private demo project: only alice and admins can see it.',
      visibility: 'private',
    });
    tasks.create({ projectId: priv.id, createdBy: alice.id, title: 'Prepare salary review', status: 'todo', priority: 'high', position: 0 });
    tasks.create({ projectId: priv.id, createdBy: alice.id, title: 'Draft Q3 budget', status: 'doing', priority: 'medium', position: 1 });
  })();
  console.log('[seed] created demo projects (1 public, 1 private) with tasks and comments');
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(closeDb);
