'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { makeApp, register, makeAdmin, as, createProject, createTask, createComment, getDb } = require('./helpers');

const app = makeApp();
const FORBIDDEN = { error: 'Forbidden' };

test('401 on every Phase 3 route without a session', async () => {
  const id = crypto.randomUUID();
  const routes = [
    ['get', '/api/projects'],
    ['post', '/api/projects'],
    ['get', `/api/projects/${id}`],
    ['patch', `/api/projects/${id}`],
    ['delete', `/api/projects/${id}`],
    ['get', `/api/projects/${id}/tasks`],
    ['post', `/api/projects/${id}/tasks`],
    ['get', `/api/tasks/${id}`],
    ['patch', `/api/tasks/${id}`],
    ['delete', `/api/tasks/${id}`],
    ['get', `/api/tasks/${id}/comments`],
    ['post', `/api/tasks/${id}/comments`],
    ['patch', `/api/comments/${id}`],
    ['delete', `/api/comments/${id}`],
    ['get', '/api/search?q=x'],
  ];
  for (const [method, url] of routes) {
    const res = await request(app)[method](url);
    assert.equal(res.status, 401, `${method.toUpperCase()} ${url}`);
    assert.deepEqual(res.body, { error: 'Authentication required' });
  }
});

test('create: owner comes from the session; owner_id / id / role in the body are rejected', async () => {
  const a = await register(app);
  const b = await register(app);
  const p = await createProject(app, a, { name: 'Mine', visibility: 'public' });
  assert.equal(p.owner.id, a.user.id);
  assert.equal(p.owner.username, a.username);
  assert.deepEqual(Object.keys(p).sort(), ['created_at', 'description', 'id', 'name', 'owner', 'updated_at', 'visibility']);
  assert.deepEqual(Object.keys(p.owner).sort(), ['id', 'username']);

  for (const extra of [{ owner_id: b.user.id }, { id: crypto.randomUUID() }, { role: 'admin' }]) {
    await as(app, a).post('/api/projects').send({ name: 'x', ...extra }).expect(400);
  }
  await as(app, a).post('/api/projects').send({ name: 'x', visibility: 'secret' }).expect(400);
  await as(app, a).post('/api/projects').send({ name: '' }).expect(400);
});

test('IDOR: user B gets an identical 403 for A\'s private project, a nonexistent one, and a malformed id', async () => {
  const a = await register(app);
  const b = await register(app);
  const p = await createProject(app, a, { name: 'Secret plan', visibility: 'private' });

  const targets = [p.id, crypto.randomUUID(), 'not-a-uuid', '1%20OR%201=1'];
  for (const id of targets) {
    for (const method of ['get', 'patch', 'delete']) {
      const req = as(app, b)[method](`/api/projects/${id}`);
      const res = await (method === 'patch' ? req.send({ name: 'pwned' }) : req);
      assert.equal(res.status, 403, `${method} ${id}`);
      assert.deepEqual(res.body, FORBIDDEN);
    }
  }
  const row = getDb().prepare('SELECT name FROM projects WHERE id = ?').get(p.id);
  assert.equal(row.name, 'Secret plan');
});

test('B can read A\'s public project but cannot update or delete it', async () => {
  const a = await register(app);
  const b = await register(app);
  const p = await createProject(app, a, { visibility: 'public' });
  await as(app, b).get(`/api/projects/${p.id}`).expect(200);
  await as(app, b).patch(`/api/projects/${p.id}`).send({ name: 'pwned' }).expect(403);
  await as(app, b).delete(`/api/projects/${p.id}`).expect(403);
  // Forbidden callers never see validation errors (access check runs first).
  const res = await as(app, b).patch(`/api/projects/${p.id}`).send({ evil: 1 }).expect(403);
  assert.deepEqual(res.body, FORBIDDEN);
});

test('owner can update and delete own project', async () => {
  const a = await register(app);
  const p = await createProject(app, a);
  const res = await as(app, a).patch(`/api/projects/${p.id}`).send({ visibility: 'public', description: 'd' }).expect(200);
  assert.equal(res.body.project.visibility, 'public');
  assert.equal(res.body.project.name, p.name);
  await as(app, a).patch(`/api/projects/${p.id}`).send({}).expect(400);
  await as(app, a).patch(`/api/projects/${p.id}`).send({ owner_id: crypto.randomUUID() }).expect(400);
  await as(app, a).delete(`/api/projects/${p.id}`).expect(204);
  await as(app, a).get(`/api/projects/${p.id}`).expect(403);
});

test('admin can read a private project and delete it (cascade), but cannot edit it', async () => {
  const a = await register(app);
  const admin = await register(app);
  makeAdmin(admin.user.id);
  const p = await createProject(app, a, { visibility: 'public' });
  const t = await createTask(app, a, p.id);
  await createComment(app, a, t.id, 'c1');
  await as(app, a).patch(`/api/projects/${p.id}`).send({ visibility: 'private' }).expect(200);

  await as(app, admin).get(`/api/projects/${p.id}`).expect(200);
  await as(app, admin).get(`/api/projects/${p.id}/tasks`).expect(200);
  await as(app, admin).patch(`/api/projects/${p.id}`).send({ name: 'admin edit' }).expect(403);
  await as(app, admin).post(`/api/projects/${p.id}/tasks`).send({ title: 'admin task' }).expect(403);
  await as(app, admin).delete(`/api/projects/${p.id}`).expect(204);

  const db = getDb();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?').get(p.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM comments WHERE task_id = ?').get(t.id).n, 0);
});

test('list: own + public for users, everything for admins; filters and sort allowlist', async () => {
  const a = await register(app);
  const b = await register(app);
  const aPriv = await createProject(app, a, { visibility: 'private' });
  const aPub = await createProject(app, a, { visibility: 'public' });
  const bPriv = await createProject(app, b, { visibility: 'private' });

  const asB = await as(app, b).get('/api/projects?limit=100').expect(200);
  const idsB = asB.body.projects.map((p) => p.id);
  assert.ok(idsB.includes(aPub.id));
  assert.ok(idsB.includes(bPriv.id));
  assert.ok(!idsB.includes(aPriv.id), 'B must not see A\'s private project');

  const mine = await as(app, b).get('/api/projects?mine=true').expect(200);
  assert.deepEqual(mine.body.projects.map((p) => p.id), [bPriv.id]);

  makeAdmin(b.user.id);
  const asAdmin = await as(app, b).get('/api/projects?limit=100&visibility=private').expect(200);
  assert.ok(asAdmin.body.projects.some((p) => p.id === aPriv.id));

  for (const qs of ['sort=password_hash', 'order=;drop', 'limit=0', 'limit=101', 'limit=1e2', 'foo=bar', 'q=a&q=b']) {
    await as(app, a).get(`/api/projects?${qs}`).expect(400);
  }
  await as(app, a).get('/api/projects?sort=name&order=asc').expect(200);
});
