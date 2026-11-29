'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const config = require('../config');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

// Columns added after Phase 1. Names/definitions are hardcoded constants, never user input.
const ADDED_COLUMNS = [
  {
    table: 'users',
    column: 'private_bio',
    ddl: 'ALTER TABLE users ADD COLUMN private_bio TEXT CHECK (private_bio IS NULL OR length(private_bio) <= 1000)',
  },
];

// Phase 3: task status enum changed from ('todo','in_progress','done') to ('todo','doing','done').
// SQLite cannot alter a CHECK constraint, so the table is rebuilt (SQLite's documented
// 12-step procedure). All SQL here is constant.
const TASKS_TABLE_V2 = `
CREATE TABLE tasks_new (
  id          TEXT PRIMARY KEY CHECK (length(id) = 36),
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  status      TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  priority    TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  due_date    TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  position    INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
)`;

function migrateTaskStatus(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tasks'").get();
  if (!row || !row.sql.includes("'in_progress'")) return;

  // Foreign keys must be off, otherwise DROP TABLE tasks would cascade-delete comments/attachments.
  // This pragma is a no-op inside a transaction, so it is set outside it.
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(TASKS_TABLE_V2);
      db.exec(`INSERT INTO tasks_new (id, project_id, created_by, title, description, status,
                 priority, due_date, position, created_at, updated_at)
               SELECT id, project_id, created_by, title, description,
                 CASE status WHEN 'in_progress' THEN 'doing' ELSE status END,
                 priority, due_date, position, created_at, updated_at
               FROM tasks`);
      db.exec('DROP TABLE tasks');
      db.exec('ALTER TABLE tasks_new RENAME TO tasks');
      db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_project_status ON tasks(project_id, status)');
      if (db.pragma('foreign_key_check').length > 0) {
        throw new Error('[db] foreign key check failed during tasks migration');
      }
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

/** Brings an existing database file up to date (CREATE TABLE IF NOT EXISTS won't add columns). */
function migrate(db) {
  for (const { table, column, ddl } of ADDED_COLUMNS) {
    const cols = db.pragma(`table_info(${table})`).map((c) => c.name);
    if (!cols.includes(column)) db.exec(ddl);
  }
  migrateTaskStatus(db);
}

function openDatabase(dbPath = config.dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);

  db.pragma('foreign_keys = ON');
  if (dbPath !== ':memory:') db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  // Prevent ATTACH / load_extension style abuse even if a query were ever compromised.
  db.pragma('trusted_schema = OFF');

  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  migrate(db);

  if (db.pragma('foreign_keys', { simple: true }) !== 1) {
    throw new Error('[db] foreign key enforcement could not be enabled');
  }
  return db;
}

let instance = null;

/** Shared connection for the running app. */
function getDb() {
  if (!instance) instance = openDatabase();
  return instance;
}

function closeDb() {
  if (instance) {
    instance.close();
    instance = null;
  }
}

module.exports = { getDb, closeDb, openDatabase, migrate };
