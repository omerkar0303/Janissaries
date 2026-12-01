'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('../config');

// Stored names are server-generated: a UUID v4 without dashes (32 lowercase hex chars).
const STORED_NAME_RE = /^[0-9a-f]{32}$/;

function uploadRoot() {
  return path.resolve(config.uploadDir);
}

function ensureUploadDir() {
  fs.mkdirSync(uploadRoot(), { recursive: true, mode: 0o700 });
}

/**
 * Resolves a stored name to an absolute path inside the upload directory.
 * Throws (=> generic 500) for anything that is not a well-formed stored name or that would
 * resolve outside the directory. The client's filename never reaches this function.
 */
function resolveStoredPath(storedName) {
  if (typeof storedName !== 'string' || !STORED_NAME_RE.test(storedName)) {
    throw new Error('[storage] invalid stored name');
  }
  const root = uploadRoot();
  const full = path.resolve(root, storedName);
  const rel = path.relative(root, full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || path.dirname(full) !== root) {
    throw new Error('[storage] path escapes upload directory');
  }
  return full;
}

function newStoredName() {
  return crypto.randomUUID().replace(/-/g, '');
}

/** Writes a validated buffer under a fresh random name. 'wx' fails if the name already exists. */
async function writeNew(buffer) {
  const storedName = newStoredName();
  await fs.promises.writeFile(resolveStoredPath(storedName), buffer, { flag: 'wx', mode: 0o600 });
  return storedName;
}

function logError(message, err) {
  if (!config.isTest) console.error(message, err);
}

/** Best-effort unlink; a missing file is fine, other failures are logged (orphans get swept). */
function removeQuietly(storedName) {
  try {
    fs.unlinkSync(resolveStoredPath(storedName));
  } catch (err) {
    if (err.code !== 'ENOENT') logError('[storage] could not remove file', err);
  }
}

function removeAllQuietly(storedNames) {
  for (const name of storedNames) removeQuietly(name);
}

/**
 * Deletes files in the upload directory that no DB row references (left over by a crash or a
 * failed unlink). Only server-style names are touched; .gitkeep and anything else are left alone.
 * Run at startup only, so no upload can be in flight.
 */
function sweepOrphans(referencedNames) {
  const keep = new Set(referencedNames);
  let removed = 0;
  for (const entry of fs.readdirSync(uploadRoot(), { withFileTypes: true })) {
    if (!entry.isFile() || !STORED_NAME_RE.test(entry.name) || keep.has(entry.name)) continue;
    removeQuietly(entry.name);
    removed += 1;
  }
  return removed;
}

module.exports = {
  ensureUploadDir,
  resolveStoredPath,
  writeNew,
  removeQuietly,
  removeAllQuietly,
  sweepOrphans,
  STORED_NAME_RE,
};
