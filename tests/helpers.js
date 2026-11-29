'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('node:crypto');
const request = require('supertest');
const { createApp } = require('../src/app');
const { getDb } = require('../src/db');

const PASSWORD = 'correct-horse-battery-staple';
const HIGH_LIMITS = {
  login: { windowMs: 60_000, max: 10_000 },
  register: { windowMs: 60_000, max: 10_000 },
};

/** App with rate limits effectively disabled (rate limiting has its own test file). */
function makeApp(rateLimits = HIGH_LIMITS) {
  return createApp({ rateLimits });
}

function uniqueName(prefix = 'user') {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

/** Extracts "sid=<token>" from a response's Set-Cookie header. */
function sessionCookie(res) {
  const cookies = res.headers['set-cookie'] || [];
  const c = cookies.find((x) => x.startsWith('sid=') && !x.startsWith('sid=;'));
  return c ? c.split(';')[0] : null;
}

async function register(app, overrides = {}) {
  const username = overrides.username || uniqueName();
  const body = {
    username,
    email: overrides.email || `${username}@example.test`,
    password: overrides.password || PASSWORD,
  };
  const res = await request(app).post('/api/auth/register').send(body);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text}`);
  return {
    user: res.body.user,
    cookie: sessionCookie(res),
    csrf: res.body.csrfToken,
    username,
    password: body.password,
  };
}

function makeAdmin(userId) {
  getDb().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(userId);
}

/**
 * Authenticated request builder for a registered user: as(app, a).post(url).send(body).
 * Sets the session cookie and the CSRF token header.
 */
function as(app, who) {
  const agent = request(app);
  const wrap = (method) => (url) => {
    const req = agent[method](url).set('Cookie', who.cookie);
    return method === 'get' ? req : req.set('X-CSRF-Token', who.csrf);
  };
  return { get: wrap('get'), post: wrap('post'), patch: wrap('patch'), delete: wrap('delete') };
}

async function createProject(app, who, body = {}) {
  const res = await as(app, who)
    .post('/api/projects')
    .send({ name: body.name || uniqueName('proj'), ...body });
  if (res.status !== 201) throw new Error(`createProject failed: ${res.status} ${res.text}`);
  return res.body.project;
}

async function createTask(app, who, projectId, body = {}) {
  const res = await as(app, who)
    .post(`/api/projects/${projectId}/tasks`)
    .send({ title: body.title || uniqueName('task'), ...body });
  if (res.status !== 201) throw new Error(`createTask failed: ${res.status} ${res.text}`);
  return res.body.task;
}

async function createComment(app, who, taskId, body = 'hello') {
  const res = await as(app, who).post(`/api/tasks/${taskId}/comments`).send({ body });
  if (res.status !== 201) throw new Error(`createComment failed: ${res.status} ${res.text}`);
  return res.body.comment;
}

module.exports = {
  makeApp,
  register,
  sessionCookie,
  uniqueName,
  makeAdmin,
  as,
  createProject,
  createTask,
  createComment,
  PASSWORD,
  getDb,
};
