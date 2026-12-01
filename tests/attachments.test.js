'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  makeApp,
  register,
  makeAdmin,
  as,
  createProject,
  createTask,
  getDb,
  FIXTURES,
  upload,
  uploadedFiles,
  UPLOAD_DIR,
  removeUploadDir,
} = require('./helpers');
const storage = require('../src/services/attachmentStorage');
const attachmentModel = require('../src/models/attachmentModel');

const app = makeApp();
const FORBIDDEN = { error: 'Forbidden' };

after(() => {
  removeUploadDir();
  assert.equal(fs.existsSync(UPLOAD_DIR), false, 'temp upload dir must be removed after tests');
});

/** Collects a binary response body into a Buffer regardless of Content-Type. */
function binary(res, cb) {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

function download(who, id) {
  return as(app, who).get(`/api/attachments/${id}/download`).buffer(true).parse(binary);
}

function rowCount(taskId) {
  return getDb().prepare('SELECT COUNT(*) AS n FROM attachments WHERE task_id = ?').get(taskId).n;
}

function storedNameOf(id) {
  return getDb().prepare('SELECT stored_name FROM attachments WHERE id = ?').get(id).stored_name;
}

async function setup(visibility = 'private') {
  const a = await register(app);
  const b = await register(app);
  const p = await createProject(app, a, { visibility });
  const t = await createTask(app, a, p.id);
  return { a, b, p, t };
}

async function uploadPng(who, taskId, filename = 'pic.png') {
  const buffer = FIXTURES.png();
  const res = await upload(app, who, taskId, { buffer, filename, contentType: 'image/png' }).expect(201);
  return { att: res.body.attachment, buffer };
}

test('test upload dir is an isolated temp directory, not storage/uploads', () => {
  assert.ok(path.resolve(UPLOAD_DIR).startsWith(path.resolve(os.tmpdir())));
  assert.ok(!path.resolve(UPLOAD_DIR).includes(`${path.sep}storage${path.sep}uploads`));
});

test('owner uploads each allowed type; stored under a random 32-hex name with identical bytes', async () => {
  const { a, t } = await setup();
  const cases = [
    ['png', 'a.png', 'image/png'],
    ['jpeg', 'b.jpg', 'image/jpeg'],
    ['jpeg', 'c.JPEG', 'image/jpeg'],
    ['gif', 'd.gif', 'image/gif'],
    ['pdf', 'e.pdf', 'application/pdf'],
    ['txt', 'f.txt', 'text/plain'],
  ];
  for (const [kind, filename, contentType] of cases) {
    const buffer = FIXTURES[kind]();
    const res = await upload(app, a, t.id, { buffer, filename, contentType }).expect(201);
    const att = res.body.attachment;
    assert.deepEqual(Object.keys(att).sort(), [
      'created_at', 'filename', 'id', 'mime_type', 'size_bytes', 'task_id', 'uploader',
    ]);
    assert.equal(att.filename, filename);
    assert.equal(att.mime_type, contentType);
    assert.equal(att.size_bytes, buffer.length);
    assert.deepEqual(att.uploader, { id: a.user.id, username: a.username });
    assert.ok(!JSON.stringify(res.body).includes(storedNameOf(att.id)), 'stored name must not leak');

    const stored = storedNameOf(att.id);
    assert.match(stored, /^[0-9a-f]{32}$/);
    assert.deepEqual(fs.readFileSync(path.join(UPLOAD_DIR, stored)), buffer);
  }
});

test('list and metadata return DTOs; download returns exact bytes with safe headers', async () => {
  const { a, t } = await setup();
  const { att, buffer } = await uploadPng(a, t.id);
  const txt = FIXTURES.txt();
  const txtRes = await upload(app, a, t.id, { buffer: txt, filename: 'résumé notes.txt', contentType: 'text/plain' }).expect(201);

  const list = await as(app, a).get(`/api/tasks/${t.id}/attachments`).expect(200);
  assert.deepEqual(list.body.attachments.map((x) => x.id), [att.id, txtRes.body.attachment.id]);

  const meta = await as(app, a).get(`/api/attachments/${att.id}`).expect(200);
  assert.deepEqual(meta.body.attachment, att);

  const res = await download(a, att.id).expect(200);
  assert.deepEqual(res.body, buffer);
  assert.equal(res.headers['content-type'], 'image/png');
  assert.equal(res.headers['content-length'], String(buffer.length));
  assert.equal(res.headers['content-disposition'], 'attachment; filename=pic.png');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['content-security-policy'], "default-src 'none'; sandbox");
  assert.equal(res.headers['cache-control'], 'no-store');

  const t2 = await download(a, txtRes.body.attachment.id).expect(200);
  assert.deepEqual(t2.body, txt);
  assert.equal(t2.headers['content-type'], 'text/plain; charset=utf-8');
  // ASCII fallback + RFC 5987 UTF-8 form; non-ASCII never appears raw in the header.
  assert.equal(
    t2.headers['content-disposition'],
    `attachment; filename="r?sum? notes.txt"; filename*=UTF-8''r%C3%A9sum%C3%A9%20notes.txt`
  );
});

test('list query is strict', async () => {
  const { a, t } = await setup();
  await as(app, a).get(`/api/tasks/${t.id}/attachments?limit=0`).expect(400);
  await as(app, a).get(`/api/tasks/${t.id}/attachments?foo=1`).expect(400);
  await as(app, a).get(`/api/tasks/${t.id}/attachments?limit=5&offset=0`).expect(200);
});

test('disk cleanup: owner delete removes the row and the file; later download is 403', async () => {
  const { a, t } = await setup();
  const { att } = await uploadPng(a, t.id);
  const stored = storedNameOf(att.id);
  assert.ok(fs.existsSync(path.join(UPLOAD_DIR, stored)));

  await as(app, a).delete(`/api/attachments/${att.id}`).expect(204);
  assert.equal(rowCount(t.id), 0);
  assert.equal(fs.existsSync(path.join(UPLOAD_DIR, stored)), false);
  const res = await download(a, att.id).expect(403);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
});

test('disk cleanup: admin delete on another user\'s private project removes the file', async () => {
  const { a, b, t } = await setup('private');
  makeAdmin(b.user.id);
  const { att } = await uploadPng(a, t.id);
  const stored = storedNameOf(att.id);
  await as(app, b).delete(`/api/attachments/${att.id}`).expect(204);
  assert.equal(fs.existsSync(path.join(UPLOAD_DIR, stored)), false);
});

test('disk cleanup: deleting a task removes its files', async () => {
  const { a, p, t } = await setup();
  const other = await createTask(app, a, p.id);
  const x = await uploadPng(a, t.id);
  const y = await uploadPng(a, t.id);
  const keep = await uploadPng(a, other.id);
  const names = [storedNameOf(x.att.id), storedNameOf(y.att.id)];
  const keepName = storedNameOf(keep.att.id);

  await as(app, a).delete(`/api/tasks/${t.id}`).expect(204);
  for (const n of names) assert.equal(fs.existsSync(path.join(UPLOAD_DIR, n)), false);
  assert.ok(fs.existsSync(path.join(UPLOAD_DIR, keepName)), 'other task\'s file is untouched');
});

test('disk cleanup: deleting a project removes the files of all its tasks', async () => {
  const { a, p, t } = await setup();
  const t2 = await createTask(app, a, p.id);
  const names = [];
  for (const task of [t, t2]) names.push(storedNameOf((await uploadPng(a, task.id)).att.id));

  await as(app, a).delete(`/api/projects/${p.id}`).expect(204);
  for (const n of names) assert.equal(fs.existsSync(path.join(UPLOAD_DIR, n)), false);
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM attachments WHERE stored_name IN (?, ?)').get(...names).n, 0);
});

test('max 10 attachments per task: the 11th is 409 and writes nothing', async () => {
  const { a, t } = await setup();
  for (let i = 0; i < 10; i += 1) await uploadPng(a, t.id, `f${i}.png`);
  const before = uploadedFiles();
  const res = await upload(app, a, t.id, { buffer: FIXTURES.png(), filename: 'x.png', contentType: 'image/png' }).expect(409);
  assert.deepEqual(res.body, { error: 'Attachment limit reached for this task' });
  assert.deepEqual(uploadedFiles(), before);
  assert.equal(rowCount(t.id), 10);
});

test('orphan sweep removes unreferenced files and keeps referenced ones and .gitkeep', async () => {
  const { a, t } = await setup();
  const { att } = await uploadPng(a, t.id);
  const orphan = crypto.randomUUID().replace(/-/g, '');
  fs.writeFileSync(path.join(UPLOAD_DIR, orphan), 'junk');
  fs.writeFileSync(path.join(UPLOAD_DIR, '.gitkeep'), '');

  const removed = storage.sweepOrphans(attachmentModel.allStoredNames());
  assert.equal(removed, 1);
  assert.equal(fs.existsSync(path.join(UPLOAD_DIR, orphan)), false);
  assert.ok(fs.existsSync(path.join(UPLOAD_DIR, storedNameOf(att.id))));
  assert.ok(fs.existsSync(path.join(UPLOAD_DIR, '.gitkeep')));
  fs.unlinkSync(path.join(UPLOAD_DIR, '.gitkeep'));
});

// ---------- Access matrix ----------

test('access matrix: owner / other user / admin on public and private projects', async () => {
  const expected = {
    public: { owner: [201, 200, 200, 204], other: [403, 200, 200, 403], admin: [403, 200, 200, 204] },
    private: { owner: [201, 200, 200, 204], other: [403, 403, 403, 403], admin: [403, 200, 200, 204] },
  };
  for (const visibility of ['public', 'private']) {
    const { a: owner, b: other, t } = await setup(visibility);
    const admin = await register(app);
    makeAdmin(admin.user.id);
    const actors = { owner, other, admin };

    for (const [role, [up, list, dl, del]] of Object.entries(expected[visibility])) {
      const who = actors[role];
      const label = `${visibility}/${role}`;
      const u = await upload(app, who, t.id, { buffer: FIXTURES.png(), filename: 'm.png', contentType: 'image/png' });
      assert.equal(u.status, up, `${label} upload`);

      const { att } = await uploadPng(owner, t.id); // fresh target for each actor
      assert.equal((await as(app, who).get(`/api/tasks/${t.id}/attachments`)).status, list, `${label} list`);
      assert.equal((await as(app, who).get(`/api/attachments/${att.id}`)).status, list, `${label} metadata`);
      assert.equal((await download(who, att.id)).status, dl, `${label} download`);
      assert.equal((await as(app, who).delete(`/api/attachments/${att.id}`)).status, del, `${label} delete`);
    }
  }
});

test('401 for unauthenticated upload, list, metadata, download, delete', async () => {
  const request = require('supertest');
  const { a, t } = await setup('public');
  const { att } = await uploadPng(a, t.id);
  await request(app).post(`/api/tasks/${t.id}/attachments`).attach('file', FIXTURES.png(), 'x.png').expect(401);
  await request(app).get(`/api/tasks/${t.id}/attachments`).expect(401);
  await request(app).get(`/api/attachments/${att.id}`).expect(401);
  await request(app).get(`/api/attachments/${att.id}/download`).expect(401);
  await request(app).delete(`/api/attachments/${att.id}`).expect(401);
  assert.equal(rowCount(t.id), 1);
});

test('switching a project to private immediately blocks other users\' downloads', async () => {
  const { a, b, p, t } = await setup('public');
  const { att } = await uploadPng(a, t.id);
  await download(b, att.id).expect(200);
  await as(app, a).patch(`/api/projects/${p.id}`).send({ visibility: 'private' }).expect(200);
  const res = await download(b, att.id).expect(403);
  assert.deepEqual(JSON.parse(res.body.toString()), FORBIDDEN);
});
