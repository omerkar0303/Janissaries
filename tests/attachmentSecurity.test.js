'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const request = require('supertest');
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
const config = require('../src/config');
const storage = require('../src/services/attachmentStorage');
const { sanitizeFilename } = require('../src/services/fileCheck');

const app = makeApp();
const FORBIDDEN = { error: 'Forbidden' };
const UNSUPPORTED = { error: 'Unsupported file type' };

after(() => {
  removeUploadDir();
  assert.equal(fs.existsSync(UPLOAD_DIR), false);
});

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

/** Asserts the upload was rejected with `status` and left no file and no row behind. */
async function expectRejected(req, status, taskId, body) {
  const before = uploadedFiles();
  const res = await req;
  assert.equal(res.status, status, res.text);
  if (body) assert.deepEqual(res.body, body);
  assert.deepEqual(uploadedFiles(), before, 'no file may be left on disk');
  assert.equal(rowCount(taskId), 0, 'no row may be created');
  return res;
}

// ---------- File type spoofing ----------

test('spoofed type: HTML/script content named evil.png with image/png is rejected; input is not echoed', async () => {
  const { a, t } = await setup();
  const html = Buffer.from('<html><body><script>alert(document.cookie)</script></body></html>');
  const res = await expectRejected(
    upload(app, a, t.id, { buffer: html, filename: 'evil<script>.png', contentType: 'image/png' }),
    400,
    t.id,
    UNSUPPORTED
  );
  assert.ok(!res.text.includes('script') && !res.text.includes('evil'), 'error must not echo user input');
});

test('extension / content / declared MIME must all agree', async () => {
  const { a, t } = await setup();
  const png = FIXTURES.png();
  // real PNG with a .pdf name
  await expectRejected(upload(app, a, t.id, { buffer: png, filename: 'x.pdf', contentType: 'application/pdf' }), 400, t.id, UNSUPPORTED);
  // real PNG with a .png name but a lying Content-Type
  await expectRejected(upload(app, a, t.id, { buffer: png, filename: 'x.png', contentType: 'image/gif' }), 400, t.id, UNSUPPORTED);
  // real PNG named .txt (not valid UTF-8 text)
  await expectRejected(upload(app, a, t.id, { buffer: png, filename: 'x.txt', contentType: 'text/plain' }), 400, t.id, UNSUPPORTED);
  // no extension at all
  await expectRejected(upload(app, a, t.id, { buffer: png, filename: 'png', contentType: 'image/png' }), 400, t.id, UNSUPPORTED);
});

test('active / scriptable and other non-allowlisted types are rejected', async () => {
  const { a, t } = await setup();
  const cases = [
    ['page.html', 'text/html', '<!DOCTYPE html><script>alert(1)</script>'],
    ['page.htm', 'text/html', '<html></html>'],
    ['img.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'],
    ['app.js', 'application/javascript', 'alert(1)'],
    ['data.xml', 'application/xml', '<?xml version="1.0"?><a/>'],
    ['run.exe', 'application/octet-stream', 'MZ\x90\x00'],
  ];
  for (const [filename, contentType, content] of cases) {
    await expectRejected(upload(app, a, t.id, { buffer: Buffer.from(content), filename, contentType }), 400, t.id, UNSUPPORTED);
  }
});

test('txt must be valid UTF-8 with no NUL bytes', async () => {
  const { a, t } = await setup();
  const withNul = Buffer.from('hello\x00world');
  const invalidUtf8 = Buffer.from([0x68, 0x69, 0xff, 0xfe, 0xfd]);
  await expectRejected(upload(app, a, t.id, { buffer: withNul, filename: 'a.txt', contentType: 'text/plain' }), 400, t.id, UNSUPPORTED);
  await expectRejected(upload(app, a, t.id, { buffer: invalidUtf8, filename: 'b.txt', contentType: 'text/plain' }), 400, t.id, UNSUPPORTED);
});

test('markup inside a .txt is accepted as text but can only be served inert (text/plain attachment, nosniff)', async () => {
  // Documented limitation (SECURITY.md): the TXT check does not inspect what the text says.
  const { a, t } = await setup();
  const html = Buffer.from('<!DOCTYPE html><script>alert(1)</script>');
  const res = await upload(app, a, t.id, { buffer: html, filename: 'note.txt', contentType: 'text/plain' }).expect(201);
  const dl = await as(app, a).get(`/api/attachments/${res.body.attachment.id}/download`).expect(200);
  assert.equal(dl.headers['content-type'], 'text/plain; charset=utf-8');
  assert.match(dl.headers['content-disposition'], /^attachment;/);
  assert.equal(dl.headers['x-content-type-options'], 'nosniff');
  assert.equal(dl.headers['content-security-policy'], "default-src 'none'; sandbox");
});

// ---------- Filenames / path traversal ----------

test('path traversal filenames are stored under a random name inside the upload dir only', async () => {
  const { a, t } = await setup();
  const names = ['../../evil.png', '..\\..\\evil.png', '/etc/passwd.png', '....//....//evil.png'];
  const outside = [
    path.join(UPLOAD_DIR, '..', 'evil.png'),
    path.join(UPLOAD_DIR, '..', '..', 'evil.png'),
    path.join(os.tmpdir(), 'evil.png'),
    path.join(config.rootDir, 'evil.png'),
    path.join(config.rootDir, 'storage', 'evil.png'),
  ];
  for (const filename of names) {
    const before = uploadedFiles();
    const res = await upload(app, a, t.id, { buffer: FIXTURES.png(), filename, contentType: 'image/png' }).expect(201);
    const att = res.body.attachment;
    assert.ok(['evil.png', 'passwd.png'].includes(att.filename), `sanitized: ${att.filename}`);

    const stored = storedNameOf(att.id);
    assert.match(stored, /^[0-9a-f]{32}$/);
    assert.deepEqual(uploadedFiles(), [...before, stored].sort(), 'exactly one new file, inside the upload dir');
    for (const p of outside) assert.equal(fs.existsSync(p), false, `nothing written at ${p}`);
  }
});

test('display filename: control chars, bidi overrides, reserved chars removed; length bounded to 255', async () => {
  const { a, t } = await setup();
  // Characters that survive the multipart header: bidi override, zero-width space, tab, reserved chars.
  const tricky = 'inv\u202Eoi\u200Bce<b>|x?*:\t.png';
  const res = await upload(app, a, t.id, { buffer: FIXTURES.png(), filename: tricky, contentType: 'image/png' }).expect(201);
  assert.equal(res.body.attachment.filename, 'invoicebx.png');

  // Header-injection attempt via CR/LF in the filename: no injected header takes effect.
  const inj = await upload(app, a, t.id, {
    buffer: FIXTURES.png(),
    filename: 'a\r\nContent-Type: text/html\r\n.png',
    contentType: 'image/png',
  }).expect(201);
  assert.equal(inj.body.attachment.filename, 'html.png');
  assert.equal(inj.body.attachment.mime_type, 'image/png');

  // A NUL byte in the filename makes the multipart header malformed: 400, nothing written.
  const before = uploadedFiles();
  const nul = await upload(app, a, t.id, { buffer: FIXTURES.png(), filename: 'nul\u0000x.png', contentType: 'image/png' });
  assert.equal(nul.status, 400);
  assert.deepEqual(nul.body, { error: 'Malformed multipart body' });
  assert.deepEqual(uploadedFiles(), before);

  // Unit level: every control / format character is stripped.
  assert.equal(sanitizeFilename('inv\u0000oi\u202Ece\u200B\r\n\u0007.png'), 'invoice.png');

  const long = `${'a'.repeat(1000)}.png`;
  const res2 = await upload(app, a, t.id, { buffer: FIXTURES.png(), filename: long, contentType: 'image/png' }).expect(201);
  assert.equal(Array.from(res2.body.attachment.filename).length, 255);
  assert.ok(res2.body.attachment.filename.endsWith('.png'));

  assert.equal(sanitizeFilename('..'), '');
  assert.equal(sanitizeFilename(' . hidden.txt . '), 'hidden.txt');
  assert.equal(sanitizeFilename('dir/sub\\file.gif'), 'file.gif');
});

test('resolveStoredPath rejects anything but a 32-hex server name and never leaves the upload dir', () => {
  const bad = ['../x', '..', '/etc/passwd', 'C:\\Windows\\win.ini', 'abc', `${'a'.repeat(31)}`, `${'a'.repeat(33)}`,
    `${'A'.repeat(32)}`, `../${'a'.repeat(32)}`, `${'a'.repeat(30)}/.`, '', null, undefined, 42];
  for (const name of bad) assert.throws(() => storage.resolveStoredPath(name), undefined, String(name));
  const good = crypto.randomUUID().replace(/-/g, '');
  assert.equal(storage.resolveStoredPath(good), path.join(path.resolve(UPLOAD_DIR), good));
});

// ---------- Size / shape limits ----------

test('oversized file (max + 1 bytes) is rejected with 413 and leaves nothing on disk', async () => {
  const { a, t } = await setup();
  const big = Buffer.alloc(config.maxUploadBytes + 1, 0x41);
  FIXTURES.png().copy(big, 0, 0, 8);
  await expectRejected(upload(app, a, t.id, { buffer: big, filename: 'big.png', contentType: 'image/png' }), 413, t.id, { error: 'File too large' });

  const exact = Buffer.alloc(config.maxUploadBytes, 0x41);
  FIXTURES.png().copy(exact, 0, 0, 8);
  await upload(app, a, t.id, { buffer: exact, filename: 'max.png', contentType: 'image/png' }).expect(201);
});

test('multipart shape: one file named "file", no extra fields, not empty', async () => {
  const { a, t } = await setup();
  const url = `/api/tasks/${t.id}/attachments`;
  await expectRejected(
    as(app, a).post(url).attach('file', FIXTURES.png(), 'a.png').attach('file', FIXTURES.png(), 'b.png'),
    400, t.id
  );
  await expectRejected(as(app, a).post(url).field('uploader_id', a.user.id).attach('file', FIXTURES.png(), 'a.png'), 400, t.id);
  await expectRejected(as(app, a).post(url).attach('upload', FIXTURES.png(), 'a.png'), 400, t.id);
  await expectRejected(
    as(app, a).post(url).attach('file', Buffer.alloc(0), { filename: 'e.txt', contentType: 'text/plain' }),
    400, t.id, { error: 'File is empty' }
  );
  await expectRejected(
    as(app, a).post(url).set('Content-Type', 'multipart/form-data; boundary=xyz').send('--xyz--\r\n'),
    400, t.id
  );
  await expectRejected(
    as(app, a).post(url).set('Content-Type', 'multipart/form-data; boundary=xyz').send('--xyz\r\ngarbage'),
    400, t.id
  );
});

test('content-type gating: upload route needs multipart; other routes still reject multipart', async () => {
  const { a, t } = await setup();
  await expectRejected(as(app, a).post(`/api/tasks/${t.id}/attachments`).send({ file: 'x' }), 415, t.id);
  await as(app, a).post('/api/projects').attach('file', FIXTURES.png(), 'a.png').expect(415);
  await as(app, a).post(`/api/tasks/${t.id}/comments`).attach('file', FIXTURES.png(), 'a.png').expect(415);
});

// ---------- CSRF / Origin ----------

test('missing or wrong CSRF token on upload is 403 and writes nothing', async () => {
  const { a, t } = await setup();
  const url = `/api/tasks/${t.id}/attachments`;
  const noToken = request(app).post(url).set('Cookie', a.cookie).attach('file', FIXTURES.png(), 'a.png');
  await expectRejected(noToken, 403, t.id, { error: 'Invalid CSRF token' });
  const wrong = request(app).post(url).set('Cookie', a.cookie).set('X-CSRF-Token', 'x'.repeat(64)).attach('file', FIXTURES.png(), 'a.png');
  await expectRejected(wrong, 403, t.id, { error: 'Invalid CSRF token' });
});

test('missing or wrong CSRF token on delete is 403 and the file stays on disk', async () => {
  const { a, t } = await setup();
  const res = await upload(app, a, t.id, { buffer: FIXTURES.png(), filename: 'a.png', contentType: 'image/png' }).expect(201);
  const id = res.body.attachment.id;
  const file = path.join(UPLOAD_DIR, storedNameOf(id));

  const r1 = await request(app).delete(`/api/attachments/${id}`).set('Cookie', a.cookie).expect(403);
  assert.deepEqual(r1.body, { error: 'Invalid CSRF token' });
  await request(app).delete(`/api/attachments/${id}`).set('Cookie', a.cookie).set('X-CSRF-Token', 'nope').expect(403);
  assert.ok(fs.existsSync(file));
  assert.equal(rowCount(t.id), 1);
});

test('cross-site upload (foreign Origin / Sec-Fetch-Site) is 403', async () => {
  const { a, t } = await setup();
  await expectRejected(
    upload(app, a, t.id, { buffer: FIXTURES.png(), filename: 'a.png', contentType: 'image/png' }).set('Origin', 'https://evil.example'),
    403, t.id
  );
  await expectRejected(
    upload(app, a, t.id, { buffer: FIXTURES.png(), filename: 'a.png', contentType: 'image/png' }).set('Sec-Fetch-Site', 'cross-site'),
    403, t.id
  );
});

// ---------- Checks happen before the body is parsed ----------

/**
 * Raw client: declares an oversized multipart body (Content-Length > max) but only sends the
 * first 64 KB, then waits. A server that parsed/buffered the body first could never answer
 * (it would wait for the rest); answering 401/403 proves the checks ran before parsing.
 */
function partialUpload(urlPath, headers) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const boundary = 'x' + crypto.randomBytes(8).toString('hex');
      const head = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.png"\r\nContent-Type: image/png\r\n\r\n`
      );
      const declared = config.maxUploadBytes + 1024 * 1024;
      const req = http.request({
        host: '127.0.0.1',
        port: server.address().port,
        method: 'POST',
        path: urlPath,
        headers: { ...headers, 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': declared },
      });
      const timer = setTimeout(() => finish(new Error('server waited for the body instead of rejecting early')), 5000);
      function finish(err, value) {
        clearTimeout(timer);
        req.destroy();
        server.close();
        if (err) reject(err);
        else resolve(value);
      }
      req.on('response', (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => finish(null, { status: res.statusCode, body: Buffer.concat(chunks).toString() }));
      });
      req.on('error', () => {}); // the server closing a half-sent request is expected
      req.write(head);
      req.write(Buffer.alloc(64 * 1024, 0x41)); // never .end(): the rest of the body is never sent
    });
  });
}

test('auth, CSRF and ownership are checked before the multipart body is parsed or buffered', async () => {
  const { a, b, t } = await setup('private');
  const url = `/api/tasks/${t.id}/attachments`;
  const before = uploadedFiles();

  // (1) Oversized, half-sent body: rejected immediately without waiting for the rest.
  assert.equal((await partialUpload(url, {})).status, 401);
  assert.equal((await partialUpload(url, { Cookie: a.cookie })).status, 403); // no CSRF token
  const asB = await partialUpload(url, { Cookie: b.cookie, 'X-CSRF-Token': b.csrf });
  assert.equal(asB.status, 403); // B does not own the project
  assert.deepEqual(JSON.parse(asB.body), FORBIDDEN);

  // (2) Malformed multipart: the parser would answer 400; unauthorized callers get 401/403 instead.
  const garbage = (req) => req.set('Content-Type', 'multipart/form-data; boundary=xyz').send('--xyz\r\ngarbage');
  await garbage(request(app).post(url)).expect(401);
  await garbage(request(app).post(url).set('Cookie', a.cookie)).expect(403);
  await garbage(as(app, b).post(url)).expect(403);
  await garbage(as(app, a).post(url)).expect(400); // only the owner's request reaches the parser

  assert.deepEqual(uploadedFiles(), before);
  assert.equal(rowCount(t.id), 0);
});

// ---------- IDOR ----------

test('IDOR: user B cannot list, read, download, delete, or upload on A\'s private project; same 403 as nonexistent/invalid', async () => {
  const { a, b, t } = await setup('private');
  const original = FIXTURES.png();
  const up = await upload(app, a, t.id, { buffer: original, filename: 'secret.png', contentType: 'image/png' }).expect(201);
  const id = up.body.attachment.id;
  const file = path.join(UPLOAD_DIR, storedNameOf(id));

  const attempts = [
    as(app, b).get(`/api/tasks/${t.id}/attachments`),
    as(app, b).get(`/api/attachments/${id}`),
    as(app, b).get(`/api/attachments/${id}/download`),
    as(app, b).delete(`/api/attachments/${id}`),
    as(app, b).post(`/api/tasks/${t.id}/attachments`).attach('file', FIXTURES.png(), 'x.png'),
  ];
  for (const req of attempts) {
    const res = await req;
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, FORBIDDEN);
  }

  // Nonexistent and malformed IDs give the identical response.
  const random = crypto.randomUUID();
  for (const bad of [random, 'not-a-uuid', '..%2F..%2Fetc%2Fpasswd', `${random}x`]) {
    for (const url of [`/api/attachments/${bad}`, `/api/attachments/${bad}/download`, `/api/tasks/${bad}/attachments`]) {
      const res = await as(app, b).get(url);
      assert.equal(res.status, 403, url);
      assert.deepEqual(res.body, FORBIDDEN);
    }
    const del = await as(app, b).delete(`/api/attachments/${bad}`);
    assert.equal(del.status, 403);
    assert.deepEqual(del.body, FORBIDDEN);
  }

  // A's file and row are untouched.
  assert.deepEqual(fs.readFileSync(file), original);
  assert.equal(rowCount(t.id), 1);
});

test('admin cannot upload into another user\'s project (public or private)', async () => {
  for (const visibility of ['public', 'private']) {
    const { a, t } = await setup(visibility);
    const admin = await register(app);
    makeAdmin(admin.user.id);
    await expectRejected(
      upload(app, admin, t.id, { buffer: FIXTURES.png(), filename: 'a.png', contentType: 'image/png' }),
      403, t.id, FORBIDDEN
    );
    assert.ok(a); // owner unaffected
  }
});

test('unknown attachment routes are JSON 404', async () => {
  const { a } = await setup();
  const res = await as(app, a).get(`/api/attachments/${crypto.randomUUID()}/raw`).expect(404);
  assert.deepEqual(res.body, { error: 'Not found' });
  assert.match(res.headers['content-type'], /^application\/json/);
});
