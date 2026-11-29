'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, register, makeAdmin, as, createProject, createTask, createComment, getDb } = require('./helpers');

const app = makeApp();
const FORBIDDEN = { error: 'Forbidden' };

async function setup(visibility = 'public') {
  const a = await register(app);
  const b = await register(app);
  const p = await createProject(app, a, { visibility });
  const t = await createTask(app, a, p.id);
  return { a, b, p, t };
}

test('403: regular user B cannot comment on a task in A\'s private project', async () => {
  const { b, t } = await setup('private');
  const res = await as(app, b).post(`/api/tasks/${t.id}/comments`).send({ body: 'sneaky' }).expect(403);
  assert.deepEqual(res.body, FORBIDDEN);
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM comments WHERE task_id = ?').get(t.id).n, 0);
});

test('private project: commenting and reading comments is 403 for everyone, including owner and admin', async () => {
  const { a, b, t } = await setup('private');
  makeAdmin(b.user.id);
  for (const who of [a, b]) {
    await as(app, who).post(`/api/tasks/${t.id}/comments`).send({ body: 'hi' }).expect(403);
    await as(app, who).get(`/api/tasks/${t.id}/comments`).expect(403);
  }
});

test('public project: any logged-in user can comment and read comments', async () => {
  const { a, b, t } = await setup('public');
  const c = await createComment(app, b, t.id, 'Nice work');
  assert.equal(c.author.id, b.user.id);
  assert.deepEqual(Object.keys(c).sort(), ['author', 'body', 'created_at', 'id', 'task_id', 'updated_at']);
  const list = await as(app, a).get(`/api/tasks/${t.id}/comments`).expect(200);
  assert.deepEqual(list.body.comments.map((x) => x.body), ['Nice work']);
  await as(app, b).post(`/api/tasks/${t.id}/comments`).send({ body: '   ' }).expect(400);
  await as(app, b).post(`/api/tasks/${t.id}/comments`).send({ body: 'x', author_id: a.user.id }).expect(400);
});

test('IDOR: user A cannot edit user B\'s comment (403) and it is unchanged', async () => {
  const { a, t } = await setup('public');
  const b = await register(app);
  const c = await createComment(app, b, t.id, 'B wrote this');
  // Even the project owner cannot edit someone else's comment.
  const res = await as(app, a).patch(`/api/comments/${c.id}`).send({ body: 'pwned' }).expect(403);
  assert.deepEqual(res.body, FORBIDDEN);
  assert.equal(getDb().prepare('SELECT body FROM comments WHERE id = ?').get(c.id).body, 'B wrote this');
});

test('IDOR: user A cannot delete user B\'s comment (403) and it still exists', async () => {
  const { a, t } = await setup('public');
  const b = await register(app);
  const c = await createComment(app, b, t.id, 'B wrote this');
  const res = await as(app, a).delete(`/api/comments/${c.id}`).expect(403);
  assert.deepEqual(res.body, FORBIDDEN);
  assert.ok(getDb().prepare('SELECT 1 FROM comments WHERE id = ?').get(c.id));
});

test('author can edit and delete own comment; admin can delete any comment but not edit it', async () => {
  const { b, t } = await setup('public');
  const admin = await register(app);
  makeAdmin(admin.user.id);
  const c1 = await createComment(app, b, t.id, 'first');
  const edited = await as(app, b).patch(`/api/comments/${c1.id}`).send({ body: 'edited' }).expect(200);
  assert.equal(edited.body.comment.body, 'edited');
  await as(app, b).delete(`/api/comments/${c1.id}`).expect(204);

  const c2 = await createComment(app, b, t.id, 'second');
  await as(app, admin).patch(`/api/comments/${c2.id}`).send({ body: 'admin edit' }).expect(403);
  await as(app, admin).delete(`/api/comments/${c2.id}`).expect(204);
});

test('comments become inaccessible when the project is switched to private', async () => {
  const { a, b, p, t } = await setup('public');
  const c = await createComment(app, b, t.id, 'before');
  await as(app, a).patch(`/api/projects/${p.id}`).send({ visibility: 'private' }).expect(200);
  await as(app, b).get(`/api/tasks/${t.id}/comments`).expect(403);
  await as(app, b).patch(`/api/comments/${c.id}`).send({ body: 'after' }).expect(403);
  await as(app, b).delete(`/api/comments/${c.id}`).expect(403);
});

test('HTML in a comment is stored as data and returned as escaped JSON', async () => {
  const { b, t } = await setup('public');
  const payload = '<script>alert(1)</script><img src=x onerror=alert(1)>';
  await createComment(app, b, t.id, payload);
  const res = await as(app, b).get(`/api/tasks/${t.id}/comments`).expect(200);
  assert.match(res.headers['content-type'], /^application\/json/);
  assert.doesNotMatch(res.text, /<script>/); // json escape is on
  assert.equal(res.body.comments[0].body, payload); // data round-trips intact
});
