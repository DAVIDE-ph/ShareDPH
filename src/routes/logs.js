// Registro: consultazione ed esportazione.
import { db, get, all } from '../db.js';
import { text } from '../http.js';

function logQuery(req) {
  const where = [];
  const params = [];
  if (!req.user.is_admin) { where.push('owner_id = ?'); params.push(req.user.id); }
  const share = text(req.query.share, 50);
  if (share) { where.push('share_id = ?'); params.push(share); }
  const action = text(req.query.action, 20);
  if (action) { where.push('action = ?'); params.push(action); }
  const q = text(req.query.q, 100);
  if (q) {
    const cols = ['ip', 'browser', 'os', 'share_name', 'share_id', 'file_name', 'username', 'outcome', 'signer'];
    where.push(`(${cols.map((c) => `instr(lower(${c}), lower(?)) > 0`).join(' OR ')})`);
    params.push(...cols.map(() => q));
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

export function logRoutes(api, requireUser) {
  api.get('/logs', requireUser, (req, res) => {
    const { sql, params } = logQuery(req);
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const size = 50;
    res.json({
      total: get(`SELECT COUNT(*) AS n FROM logs ${sql}`, ...params).n,
      pageSize: size,
      rows: all(`SELECT * FROM logs ${sql} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, size, (page - 1) * size),
    });
  });

  api.get('/logs.csv', requireUser, (req, res) => {
    const { sql, params } = logQuery(req);
    const cols = ['ts', 'action', 'outcome', 'ip', 'browser', 'os', 'device', 'username', 'signer',
      'share_id', 'share_name', 'file_name', 'bytes', 'referer', 'user_agent'];
    // l'apostrofo impedisce a Excel di eseguire come formula un valore scelto dal visitatore
    const cell = (v) => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replaceAll('"', '""')}"`;
    };
    res.type('text/csv; charset=utf-8').attachment('registro.csv');
    res.write(`\ufeff${cols.join(',')}\r\n`);
    for (const row of db.prepare(`SELECT * FROM logs ${sql} ORDER BY id DESC`).iterate(...params)) {
      res.write(`${cols.map((c) => cell(c === 'ts' ? new Date(row.ts).toISOString() : row[c])).join(',')}\r\n`);
    }
    res.end();
  });
}
