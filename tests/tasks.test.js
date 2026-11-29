'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { makeApp, register, makeAdmin, as, createProject, createTask, getDb } = require('./helpers');

const app = makeApp();
const FORBIDDEN = { error: 'Forbidden' };

async function setup(visibility = 'public') {
  const a = await register(app);
  const b = await register(app);
  const p = await createProject(app, a, { visibility });
  const t = await createTask(app, a, p.id, { title: 'Original title', status: 'todo' });
  return { a, b, p, t };
}

test('IDOR: user B cannot edit user A\'s task (403) and the task is unchanged', async () => {
  const { b, t } = await setup('public');
  const res = await as(app, b).patch(`/api/tasks/${t.id}`).send({ title: 'pwned', status: 'done' }).expect(403);
  assert.deepEqual(res.body, FORBIDDEN);
  const row = getDb().prepare('SELECT title, status FROM tasks WHERE id = ?').get(t.id);
  assert.deepEqual({ ...row }, { title: 'Original title', status: 'todo' });
});

test('IDOR: user B cannot delete user A\'s task (403) and the task still exists', async () => {
  const { b, t } = await setup('public');
  const res = await as(app, b).delete(`/api/tasks/${t.id}`).expect(403);
  assert.deepEqual(res.body, FORBIDDEN);
  assert.ok(getDb().prepare('SELECT 1 FROM tasks WHERE id = ?').get(t.id));
});

test('B cannot create tasks in A\'s public project', async () => {
  const { b, p } = await setup('public');
  await as(app, b).post(`/api/projects/${p.id}/tasks`).send({ title: 'intruder' }).expect(403);
});

test('B cannot read tasks of A\'s private project (list or single); same 403 as nonexistent', async () => {
  const { b, p, t } = await setup('private');
  for (const url of [
    `/api/projects/${p.id}/tasks`,
    `/api/tasks/${t.id}`,
    `/api/tasks/${crypto.randomUUID()}`,
    '/api/tasks/../../etc',
    '/api/tasks/not-a-uuid',
  ]) {
    const res = await as(app, b).get(url);
    if (res.status === 404) continue; // path normalised away to an unknown route
    assert.equal(res.status, 403, url);
    assert.deepEqual(res.body, FORBIDDEN);
  }
});

test('B can read tasks of A\'s public project', async () => {
  const { b, p, t } = await setup('public');
  const list = await as(app, b).get(`/api/projects/${p.id}/tasks`).expect(200);
  assert.deepEqual(list.body.tasks.map((x) => x.id), [t.id]);
  const one = await as(app, b).get(`/api/tasks/${t.id}`).expect(200);
  assert.deepEqual(Object.keys(one.body.task).sort(), [
    'created_at', 'created_by', 'description', 'due_date', 'id', 'position', 'priority', 'project_id', 'status', 'title', 'updated_at',
  ]);
});

test('status is a strict enum: todo, doing, done', async () => {
  const { a, p, t } = await setup();
  for (const status of ['todo', 'doing', 'done']) {
    const res = await as(app, a).patch(`/api/tasks/${t.id}`).send({ status }).expect(200);
    assert.equal(res.body.task.status, status);
  }
  for (const status of ['in_progress', 'doing ', 'DONE', '', 1, null]) {
    await as(app, a).patch(`/api/tasks/${t.id}`).send({ status }).expect(400);
    await as(app, a).post(`/api/projects/${p.id}/tasks`).send({ title: 'x', status }).expect(400);
  }
});

test('project_id / created_by / id cannot be set by the client', async () => {
  const { a, t } = await setup();
  const other = await createProject(app, a);
  await as(app, a).patch(`/api/tasks/${t.id}`).send({ project_id: other.id }).expect(400);
  await as(app, a).patch(`/api/tasks/${t.id}`).send({ created_by: crypto.randomUUID() }).expect(400);
  await as(app, a).post(`/api/projects/${other.id}/tasks`).send({ title: 'x', id: crypto.randomUUID() }).expect(400);
});

test('owner can update and delete; filtering by status and priority; invalid dates rejected', async () => {
  const { a, p, t } = await setup();
  await createTask(app, a, p.id, { title: 'Doing one', status: 'doing', priority: 'high' });
  const res = await as(app, a).patch(`/api/tasks/${t.id}`).send({ due_date: '2026-12-31', position: 3 }).expect(200);
  assert.equal(res.body.task.due_date, '2026-12-31');
  await as(app, a).patch(`/api/tasks/${t.id}`).send({ due_date: '2026-02-30' }).expect(400);
  await as(app, a).patch(`/api/tasks/${t.id}`).send({ position: -1 }).expect(400);

  const doing = await as(app, a).get(`/api/projects/${p.id}/tasks?status=doing`).expect(200);
  assert.deepEqual(doing.body.tasks.map((x) => x.title), ['Doing one']);
  const high = await as(app, a).get(`/api/projects/${p.id}/tasks?priority=high&sort=priority&order=desc`).expect(200);
  assert.equal(high.body.tasks.length, 1);
  await as(app, a).get(`/api/projects/${p.id}/tasks?status=in_progress`).expect(400);
  await as(app, a).get(`/api/projects/${p.id}/tasks?sort=t.id`).expect(400);

  await as(app, a).delete(`/api/tasks/${t.id}`).expect(204);
  await as(app, a).get(`/api/tasks/${t.id}`).expect(403);
});

test('admin can read and delete any task but cannot edit it', async () => {
  const { b, t } = await setup('private');
  makeAdmin(b.user.id);
  await as(app, b).get(`/api/tasks/${t.id}`).expect(200);
  await as(app, b).patch(`/api/tasks/${t.id}`).send({ title: 'admin edit' }).expect(403);
  await as(app, b).delete(`/api/tasks/${t.id}`).expect(204);
});
