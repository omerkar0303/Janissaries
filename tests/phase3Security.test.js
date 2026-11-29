'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const Database = require('better-sqlite3');
const { makeApp, register, as, createProject, createTask, createComment, getDb } = require('./helpers');
const { migrate } = require('../src/db');

const app = makeApp();

test('CSRF: state-changing project/task/comment requests need the session\'s token', async () => {
  const a = await register(app);
  const b = await register(app);
  const p = await createProject(app, a, { name: 'Keep', visibility: 'public' });
  const t = await createTask(app, a, p.id, { title: 'Keep' });
  const c = await createComment(app, a, t.id, 'Keep');

  const attempts = [
    ['post', '/api/projects', { name: 'csrf' }],
    ['patch', `/api/projects/${p.id}`, { name: 'csrf' }],
    ['delete', `/api/projects/${p.id}`],
    ['post', `/api/projects/${p.id}/tasks`, { title: 'csrf' }],
    ['patch', `/api/tasks/${t.id}`, { title: 'csrf' }],
    ['delete', `/api/tasks/${t.id}`],
    ['post', `/api/tasks/${t.id}/comments`, { body: 'csrf' }],
    ['patch', `/api/comments/${c.id}`, { body: 'csrf' }],
    ['delete', `/api/comments/${c.id}`],
  ];
  for (const token of [undefined, b.csrf]) {
    for (const [method, url, body] of attempts) {
      let req = request(app)[method](url).set('Cookie', a.cookie);
      if (token) req = req.set('X-CSRF-Token', token);
      if (body) req = req.send(body);
      const res = await req;
      assert.equal(res.status, 403, `${method} ${url}`);
      assert.deepEqual(res.body, { error: 'Invalid CSRF token' });
    }
  }

  const db = getDb();
  assert.equal(db.prepare('SELECT name FROM projects WHERE id = ?').get(p.id).name, 'Keep');
  assert.equal(db.prepare('SELECT title FROM tasks WHERE id = ?').get(t.id).title, 'Keep');
  assert.equal(db.prepare('SELECT body FROM comments WHERE id = ?').get(c.id).body, 'Keep');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE name = 'csrf'").get().n, 0);
});

test('cross-origin state-changing request is rejected', async () => {
  const a = await register(app);
  await as(app, a).post('/api/projects').set('Origin', 'https://evil.example').send({ name: 'x' }).expect(403);
  await as(app, a).post('/api/projects').set('Content-Type', 'text/plain').send('{"name":"x"}').expect(415);
});

test('validation errors never echo user input', async () => {
  const a = await register(app);
  const p = await createProject(app, a);
  const marker = 'INJECTED<svg/onload=alert(1)>';
  const responses = [
    await as(app, a).post('/api/projects').send({ name: 'x', [marker]: marker }),
    await as(app, a).post('/api/projects').send({ name: 'x', visibility: marker }),
    await as(app, a).post(`/api/projects/${p.id}/tasks`).send({ title: 'x', status: marker }),
    await as(app, a).get(`/api/projects?sort=${encodeURIComponent(marker)}`),
    await as(app, a).get(`/api/projects/${p.id}/tasks?${encodeURIComponent(marker)}=1`),
  ];
  for (const res of responses) {
    assert.equal(res.status, 400);
    assert.doesNotMatch(res.text, /INJECTED|svg|onload/);
  }
});

test('unknown API routes under the new routers still return JSON 404', async () => {
  const a = await register(app);
  const p = await createProject(app, a);
  for (const url of [`/api/projects/${p.id}/tasks/x/y`, '/api/comments', '/api/searchx']) {
    const res = await as(app, a).get(url).expect(404);
    assert.deepEqual(res.body, { error: 'Not found' });
  }
});

test('migration: old in_progress CHECK is rebuilt to doing; comments survive', () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  const oldSchema = require('node:fs')
    .readFileSync(require('node:path').join(__dirname, '../src/db/schema.sql'), 'utf8')
    .replace("status IN ('todo', 'doing', 'done')", "status IN ('todo', 'in_progress', 'done')");
  db.exec(oldSchema);

  const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  db.prepare("INSERT INTO users (id, username, email, password_hash) VALUES (?, 'mig', 'm@x.test', 'h')").run(id(1));
  db.prepare("INSERT INTO projects (id, owner_id, name) VALUES (?, ?, 'p')").run(id(2), id(1));
  db.prepare("INSERT INTO tasks (id, project_id, title, status) VALUES (?, ?, 't', 'in_progress')").run(id(3), id(2));
  db.prepare("INSERT INTO comments (id, task_id, author_id, body) VALUES (?, ?, ?, 'kept')").run(id(4), id(3), id(1));

  migrate(db);

  assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(id(3)).status, 'doing');
  assert.equal(db.prepare('SELECT body FROM comments WHERE id = ?').get(id(4)).body, 'kept');
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
  assert.throws(() => db.prepare("UPDATE tasks SET status = 'in_progress' WHERE id = ?").run(id(3)));
  // FK cascade still wired to the rebuilt table.
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id(3));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM comments').get().n, 0);
  db.close();
});
