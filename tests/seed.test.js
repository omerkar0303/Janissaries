'use strict';

// Runs the real seed script (as a child process) twice against a throwaway database and
// upload directory under os.tmpdir(). It never touches data/app.db or storage/uploads/.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { checkUpload } = require('../src/services/fileCheck');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'janissaries-seed-'));
const DB_PATH = path.join(TMP, 'seed-test.db');
const UPLOAD_DIR = path.join(TMP, 'uploads');
const TABLES = ['users', 'projects', 'tasks', 'comments', 'attachments'];
const EXT_MIME = { png: 'image/png', pdf: 'application/pdf' };

after(() => {
  // Runs even if a test failed.
  fs.rmSync(TMP, { recursive: true, force: true });
});

function runSeed() {
  // Isolation guard: refuse to run unless both paths are inside the temp directory.
  const inside = (parent, child) => {
    const rel = path.relative(parent, child);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  assert.ok(inside(fs.realpathSync(os.tmpdir()), fs.realpathSync(TMP)), 'TMP must be under os.tmpdir()');
  for (const p of [DB_PATH, UPLOAD_DIR]) assert.ok(inside(TMP, p), `${p} must be inside ${TMP}`);
  const env = { ...process.env, NODE_ENV: 'test' }; // NODE_ENV=test: .env is never loaded
  for (const key of ['DB_PATH', 'UPLOAD_DIR', 'SEED_PASSWORD', 'BCRYPT_ROUNDS', 'MAX_ATTACHMENTS_PER_TASK']) delete env[key];
  Object.assign(env, { DB_PATH, UPLOAD_DIR, SEED_PASSWORD: 'seed-test-password-1234', BCRYPT_ROUNDS: '4' });
  return execFileSync(process.execPath, [path.join(ROOT, 'src', 'db', 'seed.js')], { env, cwd: ROOT, encoding: 'utf8' });
}

function snapshot() {
  const db = new Database(DB_PATH, { readonly: true });
  try {
    const counts = Object.fromEntries(TABLES.map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));
    const roles = Object.fromEntries(db.prepare('SELECT role, COUNT(*) AS n FROM users GROUP BY role').all().map((r) => [r.role, r.n]));
    const visibility = Object.fromEntries(
      db.prepare('SELECT visibility, COUNT(*) AS n FROM projects GROUP BY visibility').all().map((r) => [r.visibility, r.n])
    );
    const privateComments = db
      .prepare("SELECT COUNT(*) AS n FROM comments c JOIN tasks t ON t.id = c.task_id JOIN projects p ON p.id = t.project_id WHERE p.visibility = 'private'")
      .get().n;
    const files = db.prepare('SELECT original_name, stored_name, mime_type, size_bytes FROM attachments ORDER BY original_name').all();
    const passwordHashes = db.prepare('SELECT password_hash FROM users').all().map((r) => r.password_hash);
    return { counts, roles, visibility, privateComments, files, passwordHashes };
  } finally {
    db.close();
  }
}

test('seed creates 2+ admins, 3+ users and 20+ records, with real attachments that pass the upload checks', () => {
  runSeed();
  const s = snapshot();

  assert.ok(s.roles.admin >= 2, 'at least 2 admins');
  assert.ok(s.roles.user >= 3, 'at least 3 regular users');
  const total = Object.values(s.counts).reduce((a, b) => a + b, 0);
  assert.ok(total >= 20, `20+ records (got ${total})`);
  assert.equal(s.counts.projects, 8);
  assert.ok(s.visibility.public >= 1 && s.visibility.private >= 1, 'mix of public and private projects');
  assert.ok(s.counts.tasks >= 30);
  assert.ok(s.counts.comments >= 10);
  assert.equal(s.privateComments, 0, 'comments only on public projects');
  for (const hash of s.passwordHashes) assert.match(hash, /^\$2[aby]\$/, 'passwords stored as bcrypt hashes');

  assert.equal(s.files.length, 2);
  for (const f of s.files) {
    assert.match(f.stored_name, /^[0-9a-f]{32}$/);
    const buffer = fs.readFileSync(path.join(UPLOAD_DIR, f.stored_name));
    assert.equal(buffer.length, f.size_bytes);
    const ext = f.original_name.split('.').pop();
    const check = checkUpload({ buffer, originalName: f.original_name, declaredMime: EXT_MIME[ext] });
    assert.deepEqual(check, { ok: true, filename: f.original_name, mime: f.mime_type });
  }
  // Real formats, not just magic bytes: PNG ends with IEND, PDF has an xref table and %%EOF.
  const png = fs.readFileSync(path.join(UPLOAD_DIR, s.files.find((f) => f.mime_type === 'image/png').stored_name));
  assert.equal(png.subarray(-8, -4).toString('ascii'), 'IEND');
  const pdf = fs.readFileSync(path.join(UPLOAD_DIR, s.files.find((f) => f.mime_type === 'application/pdf').stored_name), 'latin1');
  assert.match(pdf, /^%PDF-1\.4\n[\s\S]*\nxref\n[\s\S]*startxref\n\d+\n%%EOF\n$/);
});

test('seed is idempotent: a second run creates nothing and writes no new files', () => {
  const first = snapshot();
  const filesBefore = fs.readdirSync(UPLOAD_DIR).sort();
  const out = runSeed();
  assert.match(out, /done: 0 record\(s\) created/);
  assert.deepEqual(snapshot(), first);
  assert.deepEqual(fs.readdirSync(UPLOAD_DIR).sort(), filesBefore);
});
