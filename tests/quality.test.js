'use strict';

// Phase 6 quality floor: exact dependency pins that match the lockfile, and no hardcoded
// secrets in shipped code or in .env.example. Read-only: inspects repository files only.

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, name), 'utf8'));

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (/\.(js|html|css|sql|json)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('every dependency is pinned to an exact version that matches package-lock.json', () => {
  const pkg = readJson('package.json');
  const lock = readJson('package-lock.json');
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.ok(Object.keys(all).length > 0);
  for (const [name, spec] of Object.entries(all)) {
    assert.match(spec, /^\d+\.\d+\.\d+$/, `${name}@${spec} must be an exact version (no ^, ~, ranges or tags)`);
    assert.equal(lock.packages[`node_modules/${name}`].version, spec, `${name} lockfile version`);
  }
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
  assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
});

test('no hardcoded secrets in src/ or public/, and .env.example holds placeholders only', () => {
  const patterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /\b(?:session_?secret|seed_?password|api_?key|secret_?key|access_?token)\b\s*[:=]\s*['"`][^'"`\s]{8,}['"`]/i,
    /\b[0-9a-f]{64,}\b/i, // long hex blobs (e.g. a pasted SESSION_SECRET)
    /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
    /\bgh[pousr]_[A-Za-z0-9]{30,}\b/, // GitHub tokens
  ];
  for (const file of [...listFiles(path.join(ROOT, 'src')), ...listFiles(path.join(ROOT, 'public'))]) {
    const text = fs.readFileSync(file, 'utf8');
    for (const re of patterns) assert.doesNotMatch(text, re, `${path.relative(ROOT, file)} matches ${re}`);
  }

  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  const values = Object.fromEntries(
    example.split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => l.split(/=(.*)/s).slice(0, 2))
  );
  assert.equal(values.SESSION_SECRET, 'change-me-to-a-long-random-string');
  assert.equal(values.SEED_PASSWORD, 'change-me-seed-password');

  // The app refuses to boot with the SESSION_SECRET placeholder, and the seed refuses the
  // SEED_PASSWORD placeholder, so copying .env.example unchanged can never run with a known secret.
  assert.match(fs.readFileSync(path.join(ROOT, 'src', 'config.js'), 'utf8'), /'change-me-to-a-long-random-string'/);
  assert.match(fs.readFileSync(path.join(ROOT, 'src', 'db', 'seed.js'), 'utf8'), /PLACEHOLDER = 'change-me-seed-password'/);
});
