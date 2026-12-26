// Operazioni sulle condivisioni usate da più rotte.
import { get, all, run } from './db.js';
import { remove } from './storage.js';
import { forget } from './cache.js';

export async function deleteShare(id) {
  const files = all('SELECT * FROM files WHERE share_id = ?', id);
  run('DELETE FROM shares WHERE id = ?', id);
  await forget(id);
  await Promise.all(files.map(remove));
}

export async function deleteUser(id) {
  for (const s of all('SELECT id FROM shares WHERE owner_id = ?', id)) await deleteShare(s.id);
  run('DELETE FROM users WHERE id = ?', id);
}

export const isLastAdmin = (id) =>
  !!get('SELECT 1 FROM users WHERE id = ? AND is_admin = 1', id)
  && get('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1').n === 1;
