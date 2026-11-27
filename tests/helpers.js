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

module.exports = { makeApp, register, sessionCookie, uniqueName, makeAdmin, PASSWORD, getDb };
