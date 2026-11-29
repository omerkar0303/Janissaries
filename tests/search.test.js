'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { makeApp, register, makeAdmin, as, createProject, createTask } = require('./helpers');

const app = makeApp();

test('F7 search never returns other users\' private projects or tasks', async () => {
  const term = `zebra${crypto.randomBytes(3).toString('hex')}`;
  const a = await register(app);
  const b = await register(app);

  const aPriv = await createProject(app, a, { name: `${term} secret project`, visibility: 'private' });
  const aPrivTask = await createTask(app, a, aPriv.id, { title: `${term} secret task` });
  const aPub = await createProject(app, a, { name: `${term} public project`, visibility: 'public' });
  const aPubTask = await createTask(app, a, aPub.id, { title: `${term} public task` });
  const bPriv = await createProject(app, b, { name: 'B private', description: `about ${term}`, visibility: 'private' });

  const res = await as(app, b).get(`/api/search?q=${term}`).expect(200);
  const projectIds = res.body.projects.map((p) => p.id);
  const taskIds = res.body.tasks.map((t) => t.id);

  assert.ok(!projectIds.includes(aPriv.id), 'A\'s private project leaked');
  assert.ok(!taskIds.includes(aPrivTask.id), 'A\'s private task leaked');
  assert.doesNotMatch(res.text, /secret/);
  assert.ok(projectIds.includes(aPub.id));
  assert.ok(taskIds.includes(aPubTask.id));
  assert.ok(projectIds.includes(bPriv.id), 'own private project is returned');

  // Admins can see private projects (consistent with the project read rule).
  const admin = await register(app);
  makeAdmin(admin.user.id);
  const adminRes = await as(app, admin).get(`/api/search?q=${term}`).expect(200);
  assert.ok(adminRes.body.projects.some((p) => p.id === aPriv.id));
  assert.ok(adminRes.body.tasks.some((t) => t.id === aPrivTask.id));
});

test('LIKE wildcards are matched literally and SQL injection strings are inert', async () => {
  const a = await register(app);
  const b = await register(app);
  await createProject(app, a, { name: 'hidden private thing', visibility: 'private' });

  for (const q of ['%', '_', '\\', "' OR 1=1 --", '%\' OR \'1\'=\'1', '") UNION SELECT password_hash FROM users --']) {
    const res = await as(app, b).get(`/api/search?q=${encodeURIComponent(q)}`).expect(200);
    assert.doesNotMatch(res.text, /hidden private thing|password_hash|\$2[aby]\$/);
    for (const p of res.body.projects) assert.ok(p.name.includes(q) || p.description.includes(q));
  }

  const literal = await createProject(app, b, { name: '100% done_ok', visibility: 'private' });
  const pct = await as(app, b).get(`/api/search?q=${encodeURIComponent('0% d')}`).expect(200);
  assert.deepEqual(pct.body.projects.map((p) => p.id), [literal.id]);
});

test('search query is validated strictly', async () => {
  const a = await register(app);
  for (const qs of ['', 'q=', `q=${'x'.repeat(101)}`, 'q=a&q=b', 'q=a&limit=51', 'q=a&extra=1']) {
    await as(app, a).get(`/api/search?${qs}`).expect(400);
  }
});
