'use strict';

// Phase 5: static frontend serving, CSP on HTML, no inline script/handlers, safe DOM sinks,
// JSON 404 for unknown /api/* paths, and storage/data directories never served statically.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// Sentinel files live ONLY in temp directories configured via env vars (never in the real
// data/ or storage/uploads/). DB_PATH must be set before the app config loads.
process.env.NODE_ENV = 'test';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'janissaries-data-'));
process.env.DB_PATH = path.join(DATA_DIR, 'frontend-test.db');

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  makeApp, register, as, createProject, createTask, upload, uploadedFiles, FIXTURES,
  UPLOAD_DIR, removeUploadDir, PASSWORD,
} = require('./helpers');
const { closeDb } = require('../src/db');
const config = require('../src/config');

const app = makeApp();
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

after(() => {
  // Runs even if tests fail: close the DB (Windows locks open files) and remove both temp dirs.
  try {
    closeDb();
  } finally {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    removeUploadDir();
  }
});

function listFiles(dir, ext) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, ext));
    else if (full.endsWith(ext)) out.push(full);
  }
  return out;
}

function toUrlPath(file) {
  return `/${path.relative(PUBLIC_DIR, file).split(path.sep).join('/')}`;
}

// ---------- Static UI serving ----------

test('GET / serves the app shell as HTML with the module entry script', async () => {
  const res = await request(app).get('/').expect(200);
  assert.match(res.headers['content-type'], /^text\/html/);
  assert.match(res.text, /<script type="module" src="\/js\/app\.js"><\/script>/);
  assert.match(res.text, /<link rel="stylesheet" href="\/css\/styles\.css">/);
  assert.match(res.text, /<main id="view"/);
});

test('every JS module reachable from /js/app.js is served same-origin as JavaScript, and none is dead', async () => {
  const seen = new Set();
  const queue = ['/js/app.js'];
  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    const res = await request(app).get(url).expect(200);
    assert.match(res.headers['content-type'], /javascript/, url);
    assert.equal(res.headers['x-content-type-options'], 'nosniff', url);
    const specs = [...res.text.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]/g)]
      .map((m) => m[1] || m[2]);
    for (const spec of specs) {
      assert.match(spec, /^\.{1,2}\//, `${url} imports a non-relative module: ${spec}`);
      queue.push(new URL(spec, `http://local${url}`).pathname);
    }
  }
  const onDisk = new Set(listFiles(path.join(PUBLIC_DIR, 'js'), '.js').map(toUrlPath));
  assert.deepEqual([...seen].sort(), [...onDisk].sort());

  const css = await request(app).get('/css/styles.css').expect(200);
  assert.match(css.headers['content-type'], /^text\/css/);
});

// ---------- CSP & security headers on HTML ----------

test('HTML responses carry the strict CSP (no unsafe-inline / unsafe-eval) and security headers', async () => {
  for (const [url, status] of [['/', 200], ['/index.html', 200], ['/404.html', 200], ['/no-such-page', 404]]) {
    const res = await request(app).get(url).expect(status);
    assert.match(res.headers['content-type'], /^text\/html/, url);
    const csp = res.headers['content-security-policy'];
    assert.ok(csp, `${url}: CSP present`);
    for (const directive of [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "script-src-attr 'none'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ]) {
      assert.ok(csp.includes(directive), `${url}: missing ${directive}`);
    }
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|unsafe-hashes|\*|https?:/, url);
    assert.equal(res.headers['x-content-type-options'], 'nosniff', url);
    assert.equal(res.headers['x-frame-options'], 'DENY', url);
    assert.equal(res.headers['referrer-policy'], 'no-referrer', url);
    assert.equal(res.headers['x-powered-by'], undefined, url);
  }
});

// ---------- No inline script / style / handlers ----------

function assertNoInlineCode(html, label) {
  assert.doesNotMatch(html, /<script\b(?![^>]*\bsrc\s*=)[^>]*>/i, `${label}: inline <script>`);
  assert.doesNotMatch(html, /<style\b/i, `${label}: inline <style>`);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${label}: inline event handler`);
  assert.doesNotMatch(html, /\sstyle\s*=/i, `${label}: inline style attribute`);
  assert.doesNotMatch(html, /javascript:/i, `${label}: javascript: URL`);
  assert.doesNotMatch(html, /\b(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i, `${label}: external resource`);
}

test('served and on-disk HTML has no inline scripts, styles, event handlers or external resources', async () => {
  const files = listFiles(PUBLIC_DIR, '.html');
  assert.ok(files.length >= 2);
  for (const file of files) {
    assertNoInlineCode(fs.readFileSync(file, 'utf8'), file);
    const res = await request(app).get(toUrlPath(file)).expect(200);
    assertNoInlineCode(res.text, toUrlPath(file));
  }
  const notFound = await request(app).get('/nope').expect(404);
  assertNoInlineCode(notFound.text, '404 response');
});

test('frontend JS never uses HTML-parsing sinks, eval, web storage or external imports', () => {
  const forbidden = [
    [/\.innerHTML\b/, 'innerHTML'],
    [/\.outerHTML\b/, 'outerHTML'],
    [/insertAdjacentHTML/, 'insertAdjacentHTML'],
    [/document\.write/, 'document.write'],
    [/\beval\s*\(/, 'eval'],
    [/\bnew\s+Function\b/, 'new Function'],
    [/\bset(?:Timeout|Interval)\s*\(\s*['"`]/, 'string timer'],
    [/\blocalStorage\b/, 'localStorage'],
    [/\bsessionStorage\b/, 'sessionStorage'],
    [/document\.cookie/, 'document.cookie'],
    [/\.srcdoc\b/, 'srcdoc'],
    [/createContextualFragment|DOMParser/, 'HTML parser'],
    [/setAttribute\(\s*['"](?:on|style)/i, 'setAttribute on*/style'],
    [/javascript:/i, 'javascript: URL'],
    [/['"]https?:\/\//, 'external URL'],
  ];
  const files = listFiles(path.join(PUBLIC_DIR, 'js'), '.js');
  assert.ok(files.length >= 6);
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const [re, name] of forbidden) {
      assert.doesNotMatch(src, re, `${path.relative(PUBLIC_DIR, file)} uses ${name}`);
    }
  }
});

// ---------- API routing stays JSON ----------

test('unknown /api/* paths return JSON 404, never the HTML app shell or static files', async () => {
  const paths = ['/api', '/api/', '/api/nope', '/api/index.html', '/api/404.html', '/api/js/app.js', '/api/css/styles.css', '/api/projects-x'];
  for (const p of paths) {
    const res = await request(app).get(p).expect(404);
    assert.match(res.headers['content-type'], /^application\/json/, p);
    assert.deepEqual(res.body, { error: 'Not found' }, p);
    assert.doesNotMatch(res.text, /<html|<script/i, p);
  }
  const post = await request(app).post('/api/nope').send({ a: 1 }).expect(404);
  assert.match(post.headers['content-type'], /^application\/json/);
  assert.deepEqual(post.body, { error: 'Not found' });
});

test('GET /api/auth/me returns the same CSRF token the login issued (used to restore the UI session)', async () => {
  const a = await register(app);
  const login = await request(app).post('/api/auth/login').send({ username: a.username, password: PASSWORD }).expect(200);
  const cookie = login.headers['set-cookie'].find((c) => c.startsWith('sid=')).split(';')[0];
  const me = await request(app).get('/api/auth/me').set('Cookie', cookie).expect(200);
  assert.equal(me.body.csrfToken, login.body.csrfToken);
  assert.equal(typeof me.body.csrfToken, 'string');
  assert.equal(me.body.user.username, a.username);
  assert.equal(me.body.user.password_hash, undefined);
  assert.match(me.headers['cache-control'], /no-store/);
});

// ---------- Upload / data directories are never static ----------

function probePaths(dir, name) {
  const base = path.basename(dir);
  return [
    `/${name}`,
    `/uploads/${name}`,
    `/storage/${name}`,
    `/storage/uploads/${name}`,
    `/data/${name}`,
    `/${base}/${name}`,
    `/..%2f${base}%2f${name}`,
    `/%2e%2e/${base}/${name}`,
    `/..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2f${base}%2f${name}`,
    `/${encodeURIComponent(path.join(dir, name))}`,
  ];
}

async function assertNotServed(urls, secret) {
  for (const url of urls) {
    const res = await request(app).get(url);
    assert.notEqual(res.status, 200, url);
    if (secret) assert.ok(!res.text.includes(secret), `${url} leaked file contents`);
  }
}

test('uploaded files are only reachable through the access-checked download endpoint', async () => {
  assert.equal(config.uploadDir, UPLOAD_DIR); // the temp test directory, not storage/uploads
  const owner = await register(app);
  const project = await createProject(app, owner);
  const task = await createTask(app, owner, project.id);
  const before = new Set(uploadedFiles());
  const res = await upload(app, owner, task.id, { buffer: FIXTURES.txt(), filename: 'secret.txt', contentType: 'text/plain' })
    .expect(201);
  const stored = uploadedFiles().filter((f) => !before.has(f));
  assert.equal(stored.length, 1);
  const contents = fs.readFileSync(path.join(UPLOAD_DIR, stored[0]), 'utf8');

  await assertNotServed(probePaths(UPLOAD_DIR, stored[0]), contents);

  // The only way in: authenticated, access-checked, always as an attachment.
  const dl = await as(app, owner).get(`/api/attachments/${res.body.attachment.id}/download`).expect(200);
  assert.match(dl.headers['content-disposition'], /^attachment;/);
  await request(app).get(`/api/attachments/${res.body.attachment.id}/download`).expect(401);
});

test('sentinel files in the temp data and upload directories are never served statically', async () => {
  const secret = `sentinel-${crypto.randomBytes(16).toString('hex')}`;
  const name = `${secret}.txt`;
  fs.writeFileSync(path.join(DATA_DIR, name), secret);
  fs.writeFileSync(path.join(UPLOAD_DIR, name), secret);
  await assertNotServed([...probePaths(DATA_DIR, name), ...probePaths(UPLOAD_DIR, name)], secret);
  await assertNotServed(probePaths(DATA_DIR, path.basename(config.dbPath)), 'SQLite format');
});

test('real repository files and directories are not served (read-only probe)', async () => {
  const probes = [
    ['/package.json', 'better-sqlite3'],
    ['/package-lock.json', 'lockfileVersion'],
    ['/src/app.js', 'createApp'],
    ['/src/config.js', 'SESSION_SECRET'],
    ['/tests/helpers.js', 'supertest'],
    ['/storage/uploads/.gitkeep', null],
    ['/storage/uploads/', null],
    ['/data/.gitkeep', null],
    ['/data/app.db', 'SQLite format'],
    ['/.env', 'SESSION_SECRET'],
    ['/.env.example', 'SESSION_SECRET'],
    ['/node_modules/express/package.json', '"name"'],
    ['/..%2fpackage.json', 'better-sqlite3'],
    ['/%2e%2e/src/app.js', 'createApp'],
    ['/js/..%2f..%2fsrc%2fapp.js', 'createApp'],
  ];
  for (const [url, marker] of probes) {
    const res = await request(app).get(url);
    assert.notEqual(res.status, 200, url);
    if (marker) assert.ok(!res.text.includes(marker), `${url} leaked repository content`);
  }
  // The static root is public/ and the upload dir can never be inside it (config guard).
  assert.equal(config.publicDir, PUBLIC_DIR);
  const rel = path.relative(config.publicDir, config.uploadDir);
  assert.ok(rel.startsWith('..') || path.isAbsolute(rel));
});
