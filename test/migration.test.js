// Un database creato dalla prima versione deve aggiornarsi senza perdere nulla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

test('aggiornamento dalla prima versione', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'share-old-'));
  const old = new DatabaseSync(path.join(dir, 'share.db'));
  old.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE shares (id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', password_hash TEXT, expires_at INTEGER,
      max_downloads INTEGER, downloads INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE files (id TEXT PRIMARY KEY, share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
      name TEXT NOT NULL, size INTEGER NOT NULL);
    INSERT INTO users VALUES (1, 'vecchio', 'aa:bb', 1, 0);
    INSERT INTO shares VALUES ('s1', 1, 'nome', '', NULL, NULL, NULL, 3, 0);
    INSERT INTO files VALUES ('f1', 's1', 'a.txt', 1);`);
  old.close();

  process.env.DATA_DIR = dir;
  const { get } = await import('../src/db.js');
  assert.equal(get('SELECT downloads FROM shares WHERE id = ?', 's1').downloads, 3);
  assert.equal(get('SELECT name FROM files WHERE share_id = ?', 's1').name, 'a.txt', 'i file non vanno persi');
  assert.equal(get('SELECT email FROM users WHERE id = 1').email, '');
  assert.equal(get("SELECT \"notnull\" AS n FROM pragma_table_info('shares') WHERE name = 'owner_id'").n, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
