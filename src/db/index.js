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

/** Brings an existing database file up to date (CREATE TABLE IF NOT EXISTS won't add columns). */
function migrate(db) {
  for (const { table, column, ddl } of ADDED_COLUMNS) {
    const cols = db.pragma(`table_info(${table})`).map((c) => c.name);
    if (!cols.includes(column)) db.exec(ddl);
  }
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

module.exports = { getDb, closeDb, openDatabase };
