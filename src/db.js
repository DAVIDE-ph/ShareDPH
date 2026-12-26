import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

export const filesDir = path.join(config.dataDir, 'files');
export const tmpDir = path.join(config.dataDir, 'tmp');
fs.mkdirSync(filesDir, { recursive: true });
fs.rmSync(tmpDir, { recursive: true, force: true }); // upload a blocchi rimasti a metà
fs.mkdirSync(tmpDir, { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, 'share.db'));
export const get = (sql, ...p) => db.prepare(sql).get(...p);
export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);

export function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const sharesTable = (name) => `
  CREATE TABLE IF NOT EXISTS ${name} (
    id TEXT PRIMARY KEY,
    owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    password_hash TEXT,
    expires_at INTEGER,
    max_downloads INTEGER,
    downloads INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );`;

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  -- password_hash vuoto = account senza password (social login)
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS identities (
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    PRIMARY KEY (provider, subject)
  );

  CREATE TABLE IF NOT EXISTS reset_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  ${sharesTable('shares')}

  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    size INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY,
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    expires_at INTEGER,
    max_uses INTEGER NOT NULL,
    uses INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  -- Il registro non ha chiavi esterne: resta anche se la condivisione viene eliminata.
  CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    action TEXT NOT NULL,
    outcome TEXT NOT NULL,
    ip TEXT NOT NULL,
    browser TEXT NOT NULL,
    os TEXT NOT NULL,
    device TEXT NOT NULL,
    user_agent TEXT NOT NULL,
    referer TEXT NOT NULL,
    username TEXT NOT NULL,
    owner_id INTEGER,
    share_id TEXT NOT NULL,
    share_name TEXT NOT NULL,
    file_name TEXT NOT NULL,
    bytes INTEGER
  );
`);

// Aggiornamento dei database creati dalla versione precedente.
function addColumn(table, name, definition) {
  if (!all(`PRAGMA table_info(${table})`).some((c) => c.name === name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}
addColumn('users', 'email', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'totp_secret', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'ldap_dn', "TEXT NOT NULL DEFAULT ''");
addColumn('files', 's3_key', 'TEXT');
addColumn('requests', 'notify', 'INTEGER NOT NULL DEFAULT 0');
addColumn('logs', 'signature_id', 'INTEGER');
addColumn('logs', 'signer', "TEXT NOT NULL DEFAULT ''");

// Come il registro, le firme restano anche se la condivisione viene eliminata.
db.exec(`CREATE TABLE IF NOT EXISTS signatures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  share_id TEXT NOT NULL,
  owner_id INTEGER,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  png BLOB NOT NULL
)`);

// le condivisioni anonime richiedono owner_id facoltativo
if (all('PRAGMA table_info(shares)').find((c) => c.name === 'owner_id').notnull) {
  db.exec(`PRAGMA foreign_keys = OFF;
    BEGIN;
    ${sharesTable('shares_new')}
    INSERT INTO shares_new SELECT id, owner_id, name, description, password_hash, expires_at,
      max_downloads, downloads, created_at FROM shares;
    DROP TABLE shares;
    ALTER TABLE shares_new RENAME TO shares;
    COMMIT;`);
}
addColumn('shares', 'require_signature', 'INTEGER NOT NULL DEFAULT 0');

db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE INDEX IF NOT EXISTS logs_share ON logs(share_id, ts);
  CREATE INDEX IF NOT EXISTS logs_owner ON logs(owner_id, ts);
  CREATE INDEX IF NOT EXISTS files_share ON files(share_id);
  CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(lower(email)) WHERE email != '';
`);
