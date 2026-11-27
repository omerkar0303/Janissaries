'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { makeApp, register, sessionCookie, uniqueName, makeAdmin, PASSWORD, getDb } = require('./helpers');

const app = makeApp();

test('register returns 201, sets a hardened session cookie and never leaks the hash', async () => {
  const username = uniqueName();
  const res = await request(app)
    .post('/api/auth/register')
    .send({ username, email: `${username}@example.test`, password: PASSWORD })
    .expect(201);

  const raw = res.headers['set-cookie'].find((c) => c.startsWith('sid='));
  assert.match(raw, /HttpOnly/i);
  assert.match(raw, /SameSite=Lax/i);
  assert.match(raw, /Max-Age=\d+/i);
  assert.match(raw, /Path=\//);

  assert.equal(res.body.user.username, username);
  assert.equal(res.body.user.role, 'user');
  assert.equal(typeof res.body.csrfToken, 'string');
  assert.doesNotMatch(res.text, /password|\$2[aby]\$/);
});

test('duplicate username or email gives the same generic 400 without echoing input', async () => {
  const a = await register(app);
  const dupUser = await request(app)
    .post('/api/auth/register')
    .send({ username: a.username, email: `${uniqueName()}@example.test`, password: PASSWORD })
    .expect(400);
  const dupEmail = await request(app)
    .post('/api/auth/register')
    .send({ username: uniqueName(), email: `${a.username}@example.test`, password: PASSWORD })
    .expect(400);

  assert.deepEqual(dupUser.body, { error: 'Registration could not be completed' });
  assert.deepEqual(dupEmail.body, dupUser.body);
  assert.ok(!dupUser.text.includes(a.username));
});

test('register rejects client-supplied role and unknown keys without naming them', async () => {
  const username = uniqueName();
  const res = await request(app)
    .post('/api/auth/register')
    .send({ username, email: `${username}@example.test`, password: PASSWORD, role: 'admin', evil_key_xyz: 1 })
    .expect(400);
  assert.equal(res.body.error, 'Invalid request');
  assert.ok(res.body.details.some((d) => d.message === 'Unknown fields are not allowed'));
  assert.doesNotMatch(res.text, /evil_key_xyz|role/);
  const row = getDb().prepare('SELECT id FROM users WHERE username = ?').get(username);
  assert.equal(row, undefined);
});

test('register enforces password length (min 12 chars, max 72 bytes)', async () => {
  const username = uniqueName();
  await request(app)
    .post('/api/auth/register')
    .send({ username, email: `${username}@example.test`, password: 'short' })
    .expect(400);
  await request(app)
    .post('/api/auth/register')
    .send({ username, email: `${username}@example.test`, password: 'ü'.repeat(40) }) // 80 bytes
    .expect(400);
});

test('login works and the session survives a "page refresh" (/me with the cookie)', async () => {
  const a = await register(app);
  const login = await request(app)
    .post('/api/auth/login')
    .send({ username: a.username, password: PASSWORD })
    .expect(200);
  const cookie = sessionCookie(login);
  assert.ok(cookie);
  assert.notEqual(cookie, a.cookie, 'login issues a fresh session token');

  const me = await request(app).get('/api/auth/me').set('Cookie', cookie).expect(200);
  assert.equal(me.body.user.id, a.user.id);
  assert.equal(me.body.csrfToken, login.body.csrfToken);
});

test('wrong password and unknown user produce the identical generic 401', async () => {
  const a = await register(app);
  const wrong = await request(app)
    .post('/api/auth/login')
    .send({ username: a.username, password: 'not-the-password!!' })
    .expect(401);
  const unknown = await request(app)
    .post('/api/auth/login')
    .send({ username: uniqueName('ghost'), password: PASSWORD })
    .expect(401);
  assert.deepEqual(wrong.body, { error: 'Invalid username or password' });
  assert.deepEqual(unknown.body, wrong.body);
  assert.equal(sessionCookie(wrong), null);
});

test('logout deletes the session server-side and clears the cookie', async () => {
  const a = await register(app);
  const res = await request(app)
    .post('/api/auth/logout')
    .set('Cookie', a.cookie)
    .set('X-CSRF-Token', a.csrf)
    .expect(204);
  const cleared = res.headers['set-cookie'].find((c) => c.startsWith('sid='));
  assert.match(cleared, /^sid=;/);
  assert.match(cleared, /Expires=Thu, 01 Jan 1970/);

  // Replaying the old cookie no longer works.
  await request(app).get('/api/auth/me').set('Cookie', a.cookie).expect(401);
  const count = getDb().prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(a.user.id);
  assert.equal(count.n, 0);
});

test('expired sessions are rejected and deleted', async () => {
  const a = await register(app);
  await request(app).get('/api/auth/me').set('Cookie', a.cookie).expect(200);

  getDb().prepare('UPDATE sessions SET expires_at = ? WHERE user_id = ?').run(Date.now() - 1000, a.user.id);

  const res = await request(app).get('/api/auth/me').set('Cookie', a.cookie).expect(401);
  assert.deepEqual(res.body, { error: 'Authentication required' });
  const count = getDb().prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(a.user.id);
  assert.equal(count.n, 0);
});

test('session TTL is applied to the DB row', async () => {
  const before = Date.now();
  const a = await register(app);
  const row = getDb().prepare('SELECT expires_at FROM sessions WHERE user_id = ?').get(a.user.id);
  const ttl = row.expires_at - before;
  assert.ok(ttl > 7 * 3600_000 && ttl <= 8 * 3600_000 + 5000, `ttl was ${ttl}`);
});

test('only an HMAC of the session token is stored', async () => {
  const a = await register(app);
  const token = a.cookie.split('=')[1];
  const rows = getDb().prepare('SELECT token_hash FROM sessions WHERE user_id = ?').all(a.user.id);
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, token);
  assert.match(rows[0].token_hash, /^[0-9a-f]{64}$/);
});

test('forged or garbage session cookies are rejected', async () => {
  const fake = crypto.randomBytes(32).toString('base64url');
  await request(app).get('/api/auth/me').set('Cookie', `sid=${fake}`).expect(401);
  await request(app).get('/api/auth/me').set('Cookie', "sid=' OR 1=1 --").expect(401);
});

test('disabled users cannot log in and their sessions are revoked', async () => {
  const admin = await register(app);
  makeAdmin(admin.user.id);
  const victim = await register(app);

  await request(app)
    .patch(`/api/admin/users/${victim.user.id}`)
    .set('Cookie', admin.cookie)
    .set('X-CSRF-Token', admin.csrf)
    .send({ is_disabled: true })
    .expect(200);

  await request(app).get('/api/auth/me').set('Cookie', victim.cookie).expect(401);
  const login = await request(app)
    .post('/api/auth/login')
    .send({ username: victim.username, password: PASSWORD })
    .expect(401);
  assert.deepEqual(login.body, { error: 'Invalid username or password' });
});

test('unauthenticated requests get 401; unknown API routes still get JSON 404', async () => {
  await request(app).get('/api/auth/me').expect(401);
  await request(app).post('/api/auth/logout').expect(401);
  await request(app).get(`/api/users/${crypto.randomUUID()}`).expect(401);
  await request(app).get('/api/admin/users').expect(401);
  const res = await request(app).get('/api/does-not-exist').expect(404);
  assert.deepEqual(res.body, { error: 'Not found' });
});
