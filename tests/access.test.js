'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { makeApp, register, makeAdmin, getDb } = require('./helpers');

const app = makeApp();

async function setupPair() {
  const a = await register(app);
  const b = await register(app);
  await request(app)
    .patch(`/api/users/${a.user.id}`)
    .set('Cookie', a.cookie)
    .set('X-CSRF-Token', a.csrf)
    .send({ bio: 'public A', private_bio: 'secret A', phone: '+90 555 000 0000' })
    .expect(200);
  return { a, b };
}

test('403: user B cannot modify user A\'s profile, and A\'s data is unchanged', async () => {
  const { a, b } = await setupPair();
  const res = await request(app)
    .patch(`/api/users/${a.user.id}`)
    .set('Cookie', b.cookie)
    .set('X-CSRF-Token', b.csrf)
    .send({ bio: 'pwned', private_bio: 'pwned' })
    .expect(403);
  assert.deepEqual(res.body, { error: 'Forbidden' });

  const row = getDb().prepare('SELECT bio, private_bio FROM users WHERE id = ?').get(a.user.id);
  assert.equal(row.bio, 'public A');
  assert.equal(row.private_bio, 'secret A');
});

test('403: user B cannot read user A\'s private profile endpoint', async () => {
  const { a, b } = await setupPair();
  const res = await request(app)
    .get(`/api/users/${a.user.id}/private`)
    .set('Cookie', b.cookie)
    .expect(403);
  assert.doesNotMatch(res.text, /secret A|555|@example\.test/);
});

test('public profile hides email, phone and private bio from other users', async () => {
  const { a, b } = await setupPair();
  const res = await request(app).get(`/api/users/${a.user.id}`).set('Cookie', b.cookie).expect(200);
  assert.deepEqual(Object.keys(res.body.profile).sort(), ['bio', 'created_at', 'id', 'username']);
  assert.equal(res.body.profile.bio, 'public A');
  assert.doesNotMatch(res.text, /secret A|555|@example\.test|password/);
});

test('owner and admin can read private fields', async () => {
  const { a, b } = await setupPair();
  const own = await request(app).get(`/api/users/${a.user.id}/private`).set('Cookie', a.cookie).expect(200);
  assert.equal(own.body.profile.private_bio, 'secret A');
  assert.equal(own.body.profile.email, `${a.username}@example.test`);

  makeAdmin(b.user.id); // role is re-read from the DB on every request
  const asAdmin = await request(app).get(`/api/users/${a.user.id}/private`).set('Cookie', b.cookie).expect(200);
  assert.equal(asAdmin.body.profile.phone, '+90 555 000 0000');
});

test('admin still cannot edit another user\'s profile (owner only)', async () => {
  const { a, b } = await setupPair();
  makeAdmin(b.user.id);
  await request(app)
    .patch(`/api/users/${a.user.id}`)
    .set('Cookie', b.cookie)
    .set('X-CSRF-Token', b.csrf)
    .send({ bio: 'admin edit' })
    .expect(403);
});

test('403: non-admin cannot use admin-only actions', async () => {
  const { a, b } = await setupPair();
  const list = await request(app).get('/api/admin/users').set('Cookie', b.cookie).expect(403);
  assert.deepEqual(list.body, { error: 'Forbidden' });

  await request(app)
    .patch(`/api/admin/users/${a.user.id}`)
    .set('Cookie', b.cookie)
    .set('X-CSRF-Token', b.csrf)
    .send({ is_disabled: true })
    .expect(403);
  const row = getDb().prepare('SELECT is_disabled FROM users WHERE id = ?').get(a.user.id);
  assert.equal(row.is_disabled, 0);
});

test('admin can list users (no hashes) but cannot disable themselves', async () => {
  const admin = await register(app);
  makeAdmin(admin.user.id);
  const list = await request(app).get('/api/admin/users').set('Cookie', admin.cookie).expect(200);
  assert.ok(list.body.users.length >= 1);
  assert.doesNotMatch(list.text, /password|\$2[aby]\$/);

  await request(app)
    .patch(`/api/admin/users/${admin.user.id}`)
    .set('Cookie', admin.cookie)
    .set('X-CSRF-Token', admin.csrf)
    .send({ is_disabled: true })
    .expect(403);
});

test('nonexistent and malformed IDs return 403, same as forbidden', async () => {
  const { b } = await setupPair();
  const missing = crypto.randomUUID();
  for (const path of [`/api/users/${missing}`, `/api/users/${missing}/private`, '/api/users/not-a-uuid', "/api/users/1' OR '1'='1"]) {
    const res = await request(app).get(path).set('Cookie', b.cookie);
    assert.equal(res.status, 403, path);
    assert.deepEqual(res.body, { error: 'Forbidden' });
  }
  await request(app)
    .patch(`/api/users/${missing}`)
    .set('Cookie', b.cookie)
    .set('X-CSRF-Token', b.csrf)
    .send({ bio: 'x' })
    .expect(403);
});

test('profile update rejects protected fields like role and email', async () => {
  const { a } = await setupPair();
  const res = await request(app)
    .patch(`/api/users/${a.user.id}`)
    .set('Cookie', a.cookie)
    .set('X-CSRF-Token', a.csrf)
    .send({ role: 'admin' })
    .expect(400);
  assert.doesNotMatch(res.text, /role/);
  const row = getDb().prepare('SELECT role FROM users WHERE id = ?').get(a.user.id);
  assert.equal(row.role, 'user');
});
