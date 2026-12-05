'use strict';

// Phase 6 red-team suite: attacker-style requests against a real HTTP server bound to
// 127.0.0.1 on an ephemeral port (never an external host). The DB is in-memory and uploads go
// to the per-process temp directory from helpers.js (never data/ or storage/uploads/).

const http = require('node:http');
const crypto = require('node:crypto');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  makeApp, register, createProject, createTask, createComment, upload, uploadedFiles,
  FIXTURES, PASSWORD, getDb, makeAdmin, UPLOAD_DIR,
} = require('./helpers');
const { createApp } = require('../src/app');
const config = require('../src/config');

const FORBIDDEN = { error: 'Forbidden' };
const servers = [];
let BASE; // http://127.0.0.1:<port> — supertest accepts a base URL in place of an app

async function listenLocal(app) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const { address, port } = server.address();
  assert.equal(address, '127.0.0.1'); // loopback only
  return `http://127.0.0.1:${port}`;
}

before(async () => {
  BASE = await listenLocal(makeApp());
});

after(async () => {
  // Runs even when tests fail; the temp upload dir is removed by helpers.js on process exit.
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
});

/** Authenticated request builder against the local server; csrf: false omits the token. */
function as(who, { csrf = true } = {}) {
  const wrap = (method) => (url) => {
    const req = request(BASE)[method](url).set('Cookie', who.cookie);
    return csrf && method !== 'get' ? req.set('X-CSRF-Token', who.csrf) : req;
  };
  return { get: wrap('get'), post: wrap('post'), patch: wrap('patch'), delete: wrap('delete') };
}

function tableCounts() {
  const db = getDb();
  const out = {};
  for (const t of ['users', 'projects', 'tasks', 'comments', 'attachments', 'sessions']) {
    out[t] = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n; // constant table names
  }
  return out;
}

const SQLI = [
  "' OR '1'='1",
  "' OR 1=1 --",
  "'; DROP TABLE users; --",
  '" OR ""="',
  "') UNION SELECT id, password_hash, email FROM users --",
  '1; SELECT * FROM sessions',
  '%',
  '_',
  "\\' OR 1=1 /*",
];

const XSS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(document.cookie)>',
  '"><svg onload=alert(1)>',
  "javascript:alert('x')",
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
];

test('server under test listens on loopback only', () => {
  assert.match(BASE, /^http:\/\/127\.0\.0\.1:\d+$/);
});

test('SQL injection strings in search, list filters, sort and login are inert', async () => {
  const victim = await register(BASE);
  const attacker = await register(BASE);
  await createProject(BASE, victim, { name: 'victim secret roadmap', visibility: 'private' });
  const before = tableCounts();

  for (const payload of SQLI) {
    const q = encodeURIComponent(payload);
    for (const url of [`/api/search?q=${q}`, `/api/projects?q=${q}`]) {
      const res = await as(attacker).get(url);
      assert.ok([200, 400].includes(res.status), `${url} -> ${res.status}`);
      assert.match(res.headers['content-type'], /application\/json/);
      assert.doesNotMatch(res.text, /victim secret roadmap|password_hash|\$2[aby]\$|SQLITE|syntax error/i);
    }
    // ORDER BY input never reaches SQL: anything outside the allowlist is a 400.
    for (const param of ['sort', 'order']) {
      const res = await as(attacker).get(`/api/projects?${param}=${q}`);
      assert.equal(res.status, 400, `${param}=${payload}`);
      assert.doesNotMatch(res.text, /SQLITE|syntax/i);
    }
    const login = await request(BASE).post('/api/auth/login').send({ username: payload, password: payload + PASSWORD });
    assert.ok([400, 401].includes(login.status), `login ${payload} -> ${login.status}`);
    assert.equal(login.headers['set-cookie'], undefined);
    const login2 = await request(BASE).post('/api/auth/login').send({ username: victim.username, password: payload });
    assert.ok([400, 401].includes(login2.status));
  }
  assert.deepEqual(tableCounts(), before, 'no rows added, dropped or leaked');
});

test('stored XSS payloads are returned as inert JSON data, never as HTML', async () => {
  const author = await register(BASE);
  const reader = await register(BASE);

  for (const payload of XSS) {
    const project = await createProject(BASE, author, { name: payload.slice(0, 100), description: payload, visibility: 'public' });
    const task = await createTask(BASE, author, project.id, { title: payload, description: payload });
    await createComment(BASE, reader, task.id, payload);

    for (const url of [`/api/projects/${project.id}`, `/api/tasks/${task.id}`, `/api/tasks/${task.id}/comments`]) {
      const res = await as(reader).get(url).expect(200);
      assert.match(res.headers['content-type'], /^application\/json/);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      // json escape: '<' and '>' never appear raw in the response bytes.
      assert.doesNotMatch(res.text, /[<>]/, url);
      assert.ok(res.text.includes(payload.includes('<') ? '\\u003c' : payload.slice(0, 10)));
    }
    const comments = await as(reader).get(`/api/tasks/${task.id}/comments`).expect(200);
    assert.equal(comments.body.comments.at(-1).body, payload, 'stored verbatim as data');
  }

  // Profile bio shown to another user.
  const bio = XSS[1];
  await as(author).patch(`/api/users/${author.user.id}`).send({ bio }).expect(200);
  const profile = await as(reader).get(`/api/users/${author.user.id}`).expect(200);
  assert.equal(profile.body.profile.bio, bio);
  assert.doesNotMatch(profile.text, /[<>]/);

  // HTML in a filename is stripped; HTML in a .txt is only ever served as an inert download.
  const project = await createProject(BASE, author, { visibility: 'public' });
  const task = await createTask(BASE, author, project.id);
  const html = Buffer.from('<script>alert(1)</script>', 'utf8');
  const up = await upload(BASE, author, task.id, { buffer: html, filename: '<img src=x onerror=alert(1)>.txt', contentType: 'text/plain' }).expect(201);
  assert.doesNotMatch(up.body.attachment.filename, /[<>"]/);
  const dl = await as(reader).get(`/api/attachments/${up.body.attachment.id}/download`).expect(200);
  assert.equal(dl.headers['content-type'], 'text/plain; charset=utf-8');
  assert.match(dl.headers['content-disposition'], /^attachment;/);
  assert.equal(dl.headers['content-security-policy'], "default-src 'none'; sandbox");

  // The HTML shell keeps the strict CSP that blocks inline script execution.
  const shell = await request(BASE).get('/').expect(200);
  const csp = shell.headers['content-security-policy'];
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
});

test('IDOR: every verb on another user\'s private resources is the same 403 as a nonexistent ID, and nothing changes', async () => {
  const a = await register(BASE);
  const b = await register(BASE);
  const priv = await createProject(BASE, a, { name: 'a private', visibility: 'private' });
  const ptask = await createTask(BASE, a, priv.id, { title: 'a private task' });
  const att = (await upload(BASE, a, ptask.id, { buffer: FIXTURES.png(), filename: 'a.png', contentType: 'image/png' }).expect(201)).body.attachment;
  const pub = await createProject(BASE, a, { visibility: 'public' });
  const pubTask = await createTask(BASE, a, pub.id);
  const aComment = await createComment(BASE, a, pubTask.id, 'a wrote this');
  const filesBefore = uploadedFiles();
  const countsBefore = tableCounts();

  const attempts = (ids) => [
    ['get', `/api/projects/${ids.project}`],
    ['patch', `/api/projects/${ids.project}`, { name: 'pwned' }],
    ['delete', `/api/projects/${ids.project}`],
    ['get', `/api/projects/${ids.project}/tasks`],
    ['post', `/api/projects/${ids.project}/tasks`, { title: 'pwned' }],
    ['get', `/api/tasks/${ids.task}`],
    ['patch', `/api/tasks/${ids.task}`, { title: 'pwned' }],
    ['delete', `/api/tasks/${ids.task}`],
    ['get', `/api/tasks/${ids.task}/comments`],
    ['post', `/api/tasks/${ids.task}/comments`, { body: 'pwned' }],
    ['get', `/api/tasks/${ids.task}/attachments`],
    ['get', `/api/attachments/${ids.attachment}`],
    ['get', `/api/attachments/${ids.attachment}/download`],
    ['delete', `/api/attachments/${ids.attachment}`],
    ['patch', `/api/comments/${ids.comment}`, { body: 'pwned' }],
    ['delete', `/api/comments/${ids.comment}`],
    ['get', `/api/users/${ids.user}/private`],
    ['patch', `/api/users/${ids.user}`, { bio: 'pwned' }],
  ];
  const real = { project: priv.id, task: ptask.id, attachment: att.id, comment: aComment.id, user: a.user.id };
  const ghost = Object.fromEntries(Object.keys(real).map((k) => [k, crypto.randomUUID()]));
  const malformed = Object.fromEntries(Object.keys(real).map((k) => [k, '1 OR 1=1']));

  for (const ids of [real, ghost, malformed]) {
    for (const [method, url, body] of attempts(ids)) {
      const req = as(b)[method](url);
      const res = body ? await req.send(body) : await req;
      assert.equal(res.status, 403, `${method.toUpperCase()} ${url}`);
      assert.deepEqual(res.body, FORBIDDEN, `${method.toUpperCase()} ${url}`);
    }
  }
  const forbiddenUpload = await upload(BASE, b, ptask.id, { buffer: FIXTURES.png(), filename: 'b.png', contentType: 'image/png' });
  assert.equal(forbiddenUpload.status, 403);

  // Nothing was modified, deleted or written.
  assert.deepEqual(tableCounts(), countsBefore);
  assert.deepEqual(uploadedFiles(), filesBefore);
  assert.equal((await as(a).get(`/api/projects/${priv.id}`).expect(200)).body.project.name, 'a private');
  assert.equal((await as(a).get(`/api/tasks/${ptask.id}`).expect(200)).body.task.title, 'a private task');

  // B's search never reveals A's private data; ownership cannot be mass-assigned.
  const search = await as(b).get('/api/search?q=private').expect(200);
  assert.doesNotMatch(search.text, /a private/);
  await as(b).post('/api/projects').send({ name: 'x', owner_id: a.user.id }).expect(400);
  const own = await createProject(BASE, b);
  await as(b).patch(`/api/projects/${own.id}`).send({ owner_id: a.user.id }).expect(400);
  await as(b).patch(`/api/users/${b.user.id}`).send({ role: 'admin' }).expect(400);
  await as(b).get('/api/admin/users').expect(403);
});

test('state-changing requests without a valid CSRF token, or from another origin, are rejected and change nothing', async () => {
  const a = await register(BASE);
  const other = await register(BASE);
  const admin = await register(BASE);
  makeAdmin(admin.user.id);
  const project = await createProject(BASE, a, { name: 'csrf target', visibility: 'public' });
  const task = await createTask(BASE, a, project.id, { title: 'csrf task' });
  const comment = await createComment(BASE, a, task.id, 'csrf comment');
  const att = (await upload(BASE, a, task.id, { buffer: FIXTURES.pdf(), filename: 'x.pdf', contentType: 'application/pdf' }).expect(201)).body.attachment;
  const countsBefore = tableCounts();
  const filesBefore = uploadedFiles();

  const routes = [
    [a, 'post', '/api/projects', { name: 'csrf new' }],
    [a, 'patch', `/api/projects/${project.id}`, { name: 'csrf pwned' }],
    [a, 'delete', `/api/projects/${project.id}`],
    [a, 'post', `/api/projects/${project.id}/tasks`, { title: 'csrf pwned' }],
    [a, 'patch', `/api/tasks/${task.id}`, { title: 'csrf pwned' }],
    [a, 'delete', `/api/tasks/${task.id}`],
    [a, 'post', `/api/tasks/${task.id}/comments`, { body: 'csrf pwned' }],
    [a, 'patch', `/api/comments/${comment.id}`, { body: 'csrf pwned' }],
    [a, 'delete', `/api/comments/${comment.id}`],
    [a, 'delete', `/api/attachments/${att.id}`],
    [a, 'patch', `/api/users/${a.user.id}`, { bio: 'csrf pwned' }],
    [a, 'post', '/api/auth/logout'],
    [admin, 'patch', `/api/admin/users/${a.user.id}`, { is_disabled: true }],
  ];
  const variants = [
    ['no token', (req) => req],
    ['empty token', (req) => req.set('X-CSRF-Token', '')],
    ['another session\'s token', (req) => req.set('X-CSRF-Token', other.csrf)],
    ['foreign Origin with valid token', (req, who) => req.set('X-CSRF-Token', who.csrf).set('Origin', 'https://evil.example')],
    ['Sec-Fetch-Site cross-site with valid token', (req, who) => req.set('X-CSRF-Token', who.csrf).set('Sec-Fetch-Site', 'cross-site')],
  ];
  for (const [label, apply] of variants) {
    for (const [who, method, url, body] of routes) {
      const req = apply(as(who, { csrf: false })[method](url), who);
      const res = body ? await req.send(body) : await req;
      assert.equal(res.status, 403, `${label}: ${method.toUpperCase()} ${url}`);
    }
    const up = await apply(as(a, { csrf: false }).post(`/api/tasks/${task.id}/attachments`), a)
      .attach('file', FIXTURES.png(), { filename: 'csrf.png', contentType: 'image/png' });
    assert.equal(up.status, 403, `${label}: upload`);
  }

  assert.deepEqual(tableCounts(), countsBefore);
  assert.deepEqual(uploadedFiles(), filesBefore);
  assert.equal((await as(a).get(`/api/projects/${project.id}`).expect(200)).body.project.name, 'csrf target');
  await as(a).get('/api/auth/me').expect(200); // logout was refused, session still valid
});

test('path traversal: encoded ../ probes and traversal IDs/filenames never escape their directories', async () => {
  const a = await register(BASE);
  const probes = [
    '/..%2f.env', '/%2e%2e/.env', '/%2e%2e%2f%2e%2e%2fdata%2fapp.db', '/..%5c..%5cpackage.json',
    '/storage/uploads/', '/data/app.db', '/js/..%2f..%2fsrc%2fconfig.js', '/%2e%2e%2fsrc%2fdb%2fschema.sql',
    '/api/..%2f..%2f.env', '/api/attachments/..%2f..%2f.env/download', '/api/attachments/%2e%2e%2f%2e%2e%2fpackage.json',
  ];
  for (const url of probes) {
    const res = await as(a).get(url);
    assert.ok([400, 403, 404].includes(res.status), `${url} -> ${res.status}`);
    assert.doesNotMatch(res.text, /SESSION_SECRET|SQLite format|better-sqlite3|CREATE TABLE/, url);
  }

  const project = await createProject(BASE, a);
  const task = await createTask(BASE, a, project.id);
  for (const filename of ['../../../.env.txt', '..\\..\\windows\\evil.txt', '/etc/passwd.txt', 'C:\\temp\\x.txt']) {
    const res = await upload(BASE, a, task.id, { buffer: FIXTURES.txt(), filename, contentType: 'text/plain' }).expect(201);
    assert.doesNotMatch(res.body.attachment.filename, /[\\/]|\.\./);
  }
  // Every stored file is a 32-hex name directly inside the temp upload dir.
  for (const name of uploadedFiles()) assert.match(name, /^[0-9a-f]{32}$/);
  assert.equal(config.uploadDir, UPLOAD_DIR);
});

test('oversized uploads and JSON bodies are rejected with 413 and nothing is stored', async () => {
  const a = await register(BASE);
  const project = await createProject(BASE, a);
  const task = await createTask(BASE, a, project.id);
  const filesBefore = uploadedFiles();
  const countsBefore = tableCounts();

  const big = Buffer.concat([FIXTURES.png(), Buffer.alloc(config.maxUploadBytes)]);
  const res = await upload(BASE, a, task.id, { buffer: big, filename: 'big.png', contentType: 'image/png' });
  assert.equal(res.status, 413);
  assert.deepEqual(res.body, { error: 'File too large' });

  const json = await as(a).post('/api/projects').send({ name: 'x', description: 'A'.repeat(200 * 1024) });
  assert.equal(json.status, 413);
  assert.deepEqual(json.body, { error: 'Request body too large' });

  assert.deepEqual(uploadedFiles(), filesBefore);
  assert.deepEqual(tableCounts(), countsBefore);
});

test('brute-force login: generic 401s, then 429 even for the correct password (default limits)', async () => {
  const base = await listenLocal(createApp()); // real default rate limits, fresh store
  const victim = await register(base);
  const answers = new Set();
  for (let i = 0; i < 10; i++) {
    // Alternating known and unknown usernames: the responses are indistinguishable.
    const username = i % 2 ? victim.username : `ghost_${i}`;
    const res = await request(base).post('/api/auth/login').send({ username, password: `guess-number-${i}-xx` });
    assert.equal(res.status, 401);
    assert.equal(res.headers['set-cookie'], undefined);
    answers.add(res.text);
  }
  assert.equal(answers.size, 1, 'one generic error for unknown user and wrong password');

  const blocked = await request(base).post('/api/auth/login').send({ username: victim.username, password: PASSWORD });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers['retry-after']);
  assert.equal(blocked.headers['set-cookie'], undefined, 'no session even with the right password');
});
