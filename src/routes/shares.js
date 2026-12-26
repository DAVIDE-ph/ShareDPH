// Condivisioni, download pubblici e richieste di file.
import path from 'node:path';
import archiver from 'archiver';
import { get, all, run } from '../db.js';
import { setting, appUrl, timespanMs } from '../settings.js';
import { sign, safeEqual, cookies, verifyPassword, isBlocked, addFailure, clearFailures, randomId } from '../security.js';
import { logEvent, setOutcome, clientIp } from '../logs.js';
import { fail, text, positiveInt } from '../http.js';
import { open } from '../storage.js';
import { cached } from '../cache.js';
import { deleteShare } from '../shares.js';
import { cookieOptions } from './auth.js';

export function loadRequest(id) {
  const r = get('SELECT * FROM requests WHERE id = ?', id);
  if (!r || (r.expires_at && r.expires_at < Date.now()) || r.uses >= r.max_uses) {
    fail(404, 'Link di caricamento inesistente, scaduto o già usato', 'This upload link does not exist, expired or was already used');
  }
  return r;
}

export function expiryFromHours(value) {
  const hours = positiveInt(value, 'Scadenza', 'expiration', 24 * 3650);
  const max = timespanMs(setting('share.maxExpiration'));
  if (max && (!hours || hours * 3600e3 > max)) {
    fail(400, 'Scadenza oltre il massimo consentito', 'Expiration exceeds the allowed maximum');
  }
  return hours ? Date.now() + hours * 3600e3 : null;
}

function loadShare(req) {
  const share = get('SELECT * FROM shares WHERE id = ?', req.params.id);
  if (!share || (share.expires_at && share.expires_at < Date.now())) {
    fail(404, 'Condivisione inesistente o scaduta', 'This share does not exist or has expired');
  }
  return share;
}
const shareToken = (share) => sign(`${share.id}|${share.created_at}|${share.password_hash}`);
const isUnlocked = (req, share) =>
  !share.password_hash || safeEqual(cookies(req)[`share_${share.id}`] || '', shareToken(share));
const limitReached = (share) => share.max_downloads !== null && share.downloads >= share.max_downloads;
const signatureToken = (share, id) => `${id}.${sign(`sig|${share.id}|${share.created_at}|${id}`)}`;
// La firma fatta da questo browser per questa condivisione, se c'è.
function signatureOf(req, share) {
  const token = cookies(req)[`sign_${share.id}`] || '';
  const id = Number(token.split('.')[0]);
  if (!id || !safeEqual(token, signatureToken(share, id))) return null;
  return get('SELECT id, first_name, last_name FROM signatures WHERE id = ?', id);
}
const PNG_PREFIX = 'data:image/png;base64,';
const filesOf = (id) => cached(id, () => all('SELECT id, name, size, s3_key FROM files WHERE share_id = ? ORDER BY name', id));

// Controlla i permessi, conta il download e lo registra. Restituisce l'id della riga di log.
function startDownload(req, share, action, file) {
  if (!isUnlocked(req, share)) {
    logEvent(req, { action, outcome: 'negato: password', share, file });
    fail(401, 'Password richiesta', 'Password required');
  }
  const signature = signatureOf(req, share);
  if (share.require_signature && !signature) {
    logEvent(req, { action, outcome: 'negato: firma', share, file });
    fail(403, 'Prima di scaricare devi firmare', 'Sign before downloading');
  }
  const counted = run(
    'UPDATE shares SET downloads = downloads + 1 WHERE id = ? AND (max_downloads IS NULL OR downloads < max_downloads)',
    share.id);
  if (!counted.changes) {
    logEvent(req, { action, outcome: 'negato: limite raggiunto', share, file, signature });
    fail(410, 'Limite di download raggiunto', 'Download limit reached');
  }
  return logEvent(req, { action, outcome: 'in corso', share, file, signature });
}

// Alla chiusura della risposta segna se il download è arrivato in fondo.
function trackOutcome(req, res, logId) {
  const socket = req.socket;
  const before = socket.bytesWritten;
  res.once('close', () => {
    // solo il contenuto, senza le intestazioni HTTP
    const sent = socket.bytesWritten - before - Buffer.byteLength(res._header || '');
    setOutcome(logId, res.writableFinished ? 'completato' : 'interrotto', Math.max(0, sent));
  });
}

export function shareRoutes(api, requireUser) {
  api.get('/shares', requireUser, (req, res) => {
    res.json(all(
      `SELECT s.id, s.name, s.expires_at, s.max_downloads, s.downloads, s.created_at,
         s.password_hash IS NOT NULL AS has_password, s.require_signature, u.username AS owner,
         (SELECT COUNT(*) FROM files WHERE share_id = s.id) AS file_count,
         (SELECT COALESCE(SUM(size), 0) FROM files WHERE share_id = s.id) AS size
       FROM shares s LEFT JOIN users u ON u.id = s.owner_id
       WHERE s.owner_id = ? OR ? ORDER BY s.created_at DESC`,
      req.user.id, req.user.is_admin));
  });

  api.delete('/shares/:id', requireUser, async (req, res) => {
    const share = get('SELECT * FROM shares WHERE id = ?', req.params.id);
    if (!share || (share.owner_id !== req.user.id && !req.user.is_admin)) {
      fail(404, 'Condivisione inesistente', 'Share not found');
    }
    await deleteShare(share.id);
    logEvent(req, { action: 'delete', share });
    res.json({ ok: true });
  });

  // --- pagina pubblica di download: non serve l'accesso ---
  api.get('/shares/:id', async (req, res) => {
    const share = loadShare(req);
    const locked = !isUnlocked(req, share);
    logEvent(req, { action: 'view', share });
    if (locked) return res.json({ locked: true });
    res.json({
      locked: false,
      id: share.id,
      name: share.name,
      description: share.description,
      expiresAt: share.expires_at,
      limitReached: limitReached(share),
      signRequired: !!share.require_signature && !signatureOf(req, share),
      files: (await filesOf(share.id)).map(({ id, name, size }) => ({ id, name, size })),
    });
  });

  api.post('/shares/:id/unlock', async (req, res) => {
    const share = loadShare(req);
    const key = `share:${share.id}:${clientIp(req)}`;
    if (isBlocked(key)) fail(429, 'Troppi tentativi, riprova tra qualche minuto', 'Too many attempts, try again in a few minutes');
    if (share.password_hash && !(await verifyPassword(req.body?.password ?? '', share.password_hash))) {
      addFailure(key);
      logEvent(req, { action: 'unlock', outcome: 'password errata', share });
      fail(401, 'Password errata', 'Wrong password');
    }
    clearFailures(key);
    logEvent(req, { action: 'unlock', share });
    res.cookie(`share_${share.id}`, shareToken(share), cookieOptions(req, { path: `/api/shares/${share.id}` }))
      .json({ ok: true });
  });

  api.post('/shares/:id/sign', (req, res) => {
    const share = loadShare(req);
    if (!isUnlocked(req, share)) fail(401, 'Password richiesta', 'Password required');
    const key = `sign:${clientIp(req)}`;
    if (isBlocked(key)) fail(429, 'Troppi tentativi, riprova tra qualche minuto', 'Too many attempts, try again in a few minutes');
    const first = text(req.body?.firstName, 60);
    const last = text(req.body?.lastName, 60);
    if (!first || !last) fail(400, 'Scrivi nome e cognome', 'Enter first and last name');
    const data = String(req.body?.signature ?? '');
    const png = data.startsWith(PNG_PREFIX) ? Buffer.from(data.slice(PNG_PREFIX.length), 'base64') : null;
    if (!png || png.length < 100 || png.length > 150000 || png.readUInt32BE(0) !== 0x89504e47) {
      fail(400, 'Firma mancante o non valida', 'Missing or invalid signature');
    }
    addFailure(key); // al massimo 10 firme ogni 15 minuti per IP
    const id = Number(run(
      'INSERT INTO signatures (ts, share_id, owner_id, first_name, last_name, png) VALUES (?, ?, ?, ?, ?, ?)',
      Date.now(), share.id, share.owner_id, first, last, png).lastInsertRowid);
    logEvent(req, { action: 'sign', share, signature: { id, first_name: first, last_name: last } });
    res.cookie(`sign_${share.id}`, signatureToken(share, id),
      cookieOptions(req, { path: `/api/shares/${share.id}`, maxAge: 3600e3 })).status(201).json({ ok: true });
  });

  // chi ha scaricato: elenco completo per il proprietario
  api.get('/shares/:id/downloads', requireUser, (req, res) => {
    const share = get('SELECT * FROM shares WHERE id = ?', req.params.id);
    if (!share || (share.owner_id !== req.user.id && !req.user.is_admin)) {
      fail(404, 'Condivisione inesistente', 'Share not found');
    }
    // la data esclude una vecchia condivisione che usava lo stesso link
    res.json(all(
      `SELECT ts, action, outcome, ip, browser, os, device, file_name, bytes, username, signer, signature_id
       FROM logs WHERE share_id = ? AND owner_id IS ? AND ts >= ? AND action IN ('download', 'download_zip', 'sign')
       ORDER BY id DESC`, share.id, share.owner_id, share.created_at));
  });

  api.get('/signatures/:id', requireUser, (req, res) => {
    const row = get('SELECT owner_id, png FROM signatures WHERE id = ?', Number(req.params.id));
    if (!row || (row.owner_id !== req.user.id && !req.user.is_admin)) fail(404, 'Firma inesistente', 'Signature not found');
    res.type('image/png').send(Buffer.from(row.png));
  });

  api.get('/shares/:id/files/:fileId', async (req, res) => {
    const share = loadShare(req);
    const file = get('SELECT * FROM files WHERE id = ? AND share_id = ?', req.params.fileId, share.id);
    if (!file) fail(404, 'File inesistente', 'File not found');
    if (req.method === 'HEAD') return res.end(); // non è un download
    const logId = startDownload(req, share, 'download', file.name);
    let stream;
    try {
      stream = await open(file);
    } catch (e) {
      setOutcome(logId, 'errore', 0);
      throw e;
    }
    trackOutcome(req, res, logId);
    // niente Range: ogni richiesta è un download intero, contato e registrato
    res.attachment(file.name);
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Length': file.size });
    stream.on('error', (e) => { console.error(e); res.destroy(); });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });

  api.get('/shares/:id/zip', async (req, res) => {
    const share = loadShare(req);
    if (req.method === 'HEAD') return res.end();
    const files = await filesOf(share.id);
    const logId = startDownload(req, share, 'download_zip', `${files.length} file (zip)`);
    trackOutcome(req, res, logId);
    res.attachment(`${share.name.replace(/[^\p{L}\p{N} ._-]/gu, '_')}.zip`);
    const zip = archiver('zip', { zlib: { level: setting('share.zipCompressionLevel') } });
    zip.on('error', (e) => { console.error(e); res.destroy(); });
    res.on('close', () => { if (!res.writableFinished) zip.abort(); });
    zip.pipe(res);
    const used = new Set();
    try {
      // uno alla volta: con S3 non conviene aprire tutte le connessioni insieme
      for (const f of files) {
        const { name, ext } = path.parse(f.name);
        let entry = f.name;
        for (let i = 2; used.has(entry.toLowerCase()); i++) entry = `${name} (${i})${ext}`;
        used.add(entry.toLowerCase());
        const stream = await open(f);
        if (res.destroyed) return stream.destroy();
        await new Promise((resolve, reject) => {
          const done = () => { res.off('close', done); zip.off('entry', done); resolve(); };
          zip.once('entry', done);
          res.once('close', done);
          stream.once('error', reject);
          zip.append(stream, { name: entry });
        });
      }
      await zip.finalize();
    } catch (e) {
      console.error(e);
      res.destroy();
    }
  });

  // --- richieste di file ---
  api.get('/requests', requireUser, (req, res) => {
    res.json(all('SELECT * FROM requests WHERE owner_id = ? ORDER BY created_at DESC', req.user.id));
  });

  api.post('/requests', requireUser, (req, res) => {
    const id = randomId(30).slice(0, setting('share.shareIdLength'));
    run('INSERT INTO requests (id, owner_id, name, expires_at, max_uses, notify, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, req.user.id, text(req.body?.name, 100) || 'Richiesta file',
      expiryFromHours(req.body?.expiresHours),
      positiveInt(req.body?.maxUses, 'Numero di utilizzi', 'number of uses', 1000) ?? 1,
      req.body?.notify ? 1 : 0, Date.now());
    res.status(201).json({ id, url: `${appUrl()}/upload/${id}` });
  });

  api.delete('/requests/:id', requireUser, (req, res) => {
    run('DELETE FROM requests WHERE id = ? AND owner_id = ?', req.params.id, req.user.id);
    res.json({ ok: true });
  });

  api.get('/requests/:id', (req, res) => {
    const r = loadRequest(req.params.id);
    res.json({ name: r.name, loginRequired: !req.user && !setting('share.allowGuestUploads') });
  });
}
