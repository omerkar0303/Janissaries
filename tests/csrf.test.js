'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { makeApp, register, PASSWORD } = require('./helpers');

const app = makeApp();

test('state-changing request without X-CSRF-Token is rejected with 403', async () => {
  const a = await register(app);
  const res = await request(app)
    .patch(`/api/users/${a.user.id}`)
    .set('Cookie', a.cookie)
    .send({ bio: 'hello' })
    .expect(403);
  assert.deepEqual(res.body, { error: 'Invalid CSRF token' });

  await request(app).post('/api/auth/logout').set('Cookie', a.cookie).expect(403);
  // Session still alive: the forged logout did nothing.
  await request(app).get('/api/auth/me').set('Cookie', a.cookie).expect(200);
});

test('wrong token, and another session\'s token, are both rejected', async () => {
  const a = await register(app);
  const b = await register(app);
  await request(app)
    .patch(`/api/users/${a.user.id}`)
    .set('Cookie', a.cookie)
    .set('X-CSRF-Token', 'x'.repeat(43))
    .send({ bio: 'hello' })
    .expect(403);
  await request(app)
    .patch(`/api/users/${a.user.id}`)
    .set('Cookie', a.cookie)
    .set('X-CSRF-Token', b.csrf)
    .send({ bio: 'hello' })
    .expect(403);
});

test('correct token is accepted', async () => {
  const a = await register(app);
  const res = await request(app)
    .patch(`/api/users/${a.user.id}`)
    .set('Cookie', a.cookie)
    .set('X-CSRF-Token', a.csrf)
    .send({ bio: 'hello' })
    .expect(200);
  assert.equal(res.body.user.bio, 'hello');
});

test('cross-origin login/register are rejected (Origin and Sec-Fetch-Site)', async () => {
  const a = await register(app);
  await request(app)
    .post('/api/auth/login')
    .set('Origin', 'https://evil.example')
    .send({ username: a.username, password: PASSWORD })
    .expect(403);
  await request(app)
    .post('/api/auth/register')
    .set('Sec-Fetch-Site', 'cross-site')
    .send({ username: 'someone_new', email: 'n@example.test', password: PASSWORD })
    .expect(403);
});

test('form-encoded (non-JSON) bodies are rejected with 415', async () => {
  const a = await register(app);
  await request(app)
    .post('/api/auth/login')
    .type('form')
    .send({ username: a.username, password: PASSWORD })
    .expect(415);
  await request(app)
    .post('/api/auth/login')
    .set('Content-Type', 'text/plain')
    .send(JSON.stringify({ username: a.username, password: PASSWORD }))
    .expect(415);
});
