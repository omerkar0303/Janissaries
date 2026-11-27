'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { uniqueName, PASSWORD } = require('./helpers'); // sets NODE_ENV=test first
const { createApp } = require('../src/app');

// Each test builds a fresh app (fresh in-memory limiter store) with the real default limits.

test('login: 10 failed attempts per window, the 11th returns 429', async () => {
  const app = createApp();
  for (let i = 0; i < 10; i++) {
    await request(app)
      .post('/api/auth/login')
      .send({ username: 'nobody_here', password: 'wrong-password-123' })
      .expect(401);
  }
  const res = await request(app)
    .post('/api/auth/login')
    .send({ username: 'nobody_here', password: 'wrong-password-123' })
    .expect(429);
  assert.deepEqual(res.body, { error: 'Too many attempts. Please try again later.' });
  assert.ok(res.headers['retry-after'], 'Retry-After header present');
  assert.ok(res.headers.ratelimit || res.headers['ratelimit-policy'], 'standard RateLimit headers present');
});

test('login: successful logins do not consume the limit', async () => {
  const app = createApp();
  const username = uniqueName();
  await request(app)
    .post('/api/auth/register')
    .send({ username, email: `${username}@example.test`, password: PASSWORD })
    .expect(201);
  for (let i = 0; i < 15; i++) {
    await request(app).post('/api/auth/login').send({ username, password: PASSWORD }).expect(200);
  }
});

test('register: 5 attempts per hour, the 6th returns 429', async () => {
  const app = createApp();
  for (let i = 0; i < 5; i++) {
    const username = uniqueName();
    await request(app)
      .post('/api/auth/register')
      .send({ username, email: `${username}@example.test`, password: PASSWORD })
      .expect(201);
  }
  const username = uniqueName();
  const res = await request(app)
    .post('/api/auth/register')
    .send({ username, email: `${username}@example.test`, password: PASSWORD })
    .expect(429);
  assert.deepEqual(res.body, { error: 'Too many attempts. Please try again later.' });
});
