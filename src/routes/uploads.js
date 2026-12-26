// Upload a blocchi: si apre una sessione, si inviano i pezzi, si completa.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { get, run, tmpDir, transaction } from '../db.js';
import { config } from '../config.js';
import { setting, appUrl, timespanMs } from '../settings.js';
import { randomId, hashPassword } from '../security.js';
import { logEvent, clientIp } from '../logs.js';
import { fail, text, positiveInt, isEmail } from '../http.js';
import { store, remove } from '../storage.js';
import { mailEnabled, sendTemplate } from '../mail.js';
import { loadRequest, expiryFromHours } from './shares.js';

const uploads = new Map();
const IDLE = 6 * 3600e3;

const cleanFileName = (name) =>
  path.posix.basename(String(name).replaceAll('\\', '/')).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 200) || 'file';

function discard(id) {
  const u = uploads.get(id);
  uploads.delete(id);
  u?.files.forEach((f) => fs.rm(f.tmp, { force: true }, () => {}));
}
setInterval(() => {
  for (const [id, u] of uploads) if (Date.now() - u.touched > IDLE && !u.busy) discard(id);
}, 600e3).unref();

function assertLinkFree(id) {
  if (get('SELECT 1 FROM shares WHERE id = ?', id)) fail(409, 'Questo link è già in uso', 'This link is already taken');
}

function randomLink() {
  let id;
  do id = randomId(30).slice(0, setting('share.shareIdLength'));
  while (get('SELECT 1 FROM shares WHERE id = ?', id));
  return id;
}

function loadUpload(req) {
  const u = uploads.get(req.params.id);
  if (!u || u.userId !== (req.user?.id ?? null)) fail(404, 'Upload scaduto, ricomincia', 'Upload expired, start again');
  u.touched = Date.now();
  return u;
}

export function uploadRoutes(api) {
  api.post('/uploads', async (req, res) => {
    const b = req.body || {};
    const request = b.requestId ? loadRequest(String(b.requestId)) : null;
    const guestAllowed = request ? setting('share.allowGuestUploads') : setting('share.allowUnauthenticatedShares');
    if (!req.user && !guestAllowed) fail(401, 'Per caricare file devi accedere', 'Sign in to upload files');

    const ip = clientIp(req);
    if ([...uploads.values()].filter((u) => u.ip === ip).length >= 10) {
      fail(429, 'Troppi upload in corso', 'Too many uploads in progress');
    }
    const list = Array.isArray(b.files) ? b.files : [];
    if (!list.length) fail(400, 'Nessun file selezionato', 'No files selected');
    if (list.length > config.maxFiles) fail(413, 'Troppi file', 'Too many files');
    if (list.some((f) => !Number.isSafeInteger(f?.size) || f.size < 0)) fail(400, 'File non valido', 'Invalid file');
    if (list.reduce((s, f) => s + f.size, 0) > setting('share.maxSize')) fail(413, 'Condivisione troppo grande', 'Share too large');

    const max = timespanMs(setting('share.maxExpiration'));
    let share;
    if (request) {
      share = {
        ownerId: request.owner_id,
        id: null,
        name: text(`${request.name} – ${text(b.sender, 60) || req.user?.username || ip}`, 100),
        description: text(b.message, 2000),
        passwordHash: null,
        requireSignature: 0,
        expiresAt: max ? Date.now() + max : null,
        maxDownloads: null,
      };
    } else {
      const link = req.user ? text(b.link, 50) : '';
      if (link && !/^[A-Za-z0-9_-]{3,50}$/.test(link)) {
        fail(400, 'Link: da 3 a 50 caratteri, solo lettere, numeri, - e _', 'Link: 3 to 50 characters, letters, digits, - and _ only');
      }
      if (link) assertLinkFree(link);
      share = {
        ownerId: req.user?.id ?? null,
        id: link || null,
        name: text(b.name, 100),
        description: text(b.description, 2000),
        passwordHash: b.password ? await hashPassword(String(b.password).slice(0, 200)) : null,
        expiresAt: expiryFromHours(b.expiresHours),
        requireSignature: b.requireSignature ? 1 : 0,
        maxDownloads: positiveInt(b.maxDownloads, 'Numero massimo di download', 'maximum downloads'),
      };
    }

    const recipients = req.user && !request ? [b.recipients ?? []].flat().map((r) => text(r, 200)).filter(Boolean) : [];
    if (recipients.length) {
      if (!setting('email.enableShareEmailRecipients') || !mailEnabled()) {
        fail(400, 'L’invio per email non è attivo', 'Email sharing is not enabled');
      }
      if (recipients.length > 20 || !recipients.every(isEmail)) fail(400, 'Destinatari non validi', 'Invalid recipients');
    }

    const id = randomId(24);
    uploads.set(id, {
      userId: req.user?.id ?? null, ip, requestId: request?.id, share, recipients, touched: Date.now(), busy: false,
      files: list.map((f, i) => ({ name: cleanFileName(f.name), size: f.size, received: 0, tmp: path.join(tmpDir, `${id}-${i}`) })),
    });
    res.status(201).json({ uploadId: id, chunkSize: setting('share.chunkSize') });
  });

  api.put('/uploads/:id/:index', async (req, res) => {
    const u = loadUpload(req);
    const file = u.files[req.params.index];
    if (!file) fail(404, 'File inesistente', 'File not found');
    // l'offset permette di ritentare un blocco fallito
    if (Number(req.query.offset) !== file.received || u.busy) {
      return res.status(409).json({ error: 'offset', received: file.received });
    }
    const room = Math.min(file.size - file.received, setting('share.chunkSize'));
    let written = 0;
    const guard = new Transform({
      transform(chunk, enc, cb) {
        written += chunk.length;
        cb(written > room ? new Error('troppo grande') : null, chunk);
      },
    });
    u.busy = true;
    try {
      // scrive sempre da "received": ciò che resta di un tentativo fallito viene sovrascritto
      if (file.received) await fs.promises.truncate(file.tmp, file.received);
      await pipeline(req, guard, fs.createWriteStream(file.tmp, { flags: file.received ? 'a' : 'w' }));
      file.received += written;
    } catch {
      fail(400, 'Blocco non ricevuto', 'Chunk not received');
    } finally {
      u.busy = false;
    }
    res.json({ received: file.received });
  });

  api.post('/uploads/:id/complete', async (req, res) => {
    const u = loadUpload(req);
    if (u.busy || u.files.some((f) => f.received !== f.size)) fail(400, 'Upload incompleto', 'Upload incomplete');
    const request = u.requestId ? loadRequest(u.requestId) : null;
    const s = u.share;
    const id = s.id || randomLink();
    assertLinkFree(id);
    const share = { id, owner_id: s.ownerId, name: s.name || u.files[0].name };

    u.busy = true;
    const stored = [];
    try {
      for (const f of u.files) {
        const fileId = randomId(18);
        if (!f.size) await fs.promises.writeFile(f.tmp, '');
        stored.push({ id: fileId, name: f.name, size: f.size, s3_key: await store(f.tmp, id, fileId) });
      }
      transaction(() => {
        assertLinkFree(id);
        // il link di richiesta può essere stato consumato nel frattempo
        if (request && !run('UPDATE requests SET uses = uses + 1 WHERE id = ? AND uses < max_uses', request.id).changes) {
          fail(404, 'Link di caricamento già usato', 'This upload link was already used');
        }
        run(`INSERT INTO shares (id, owner_id, name, description, password_hash, expires_at, max_downloads, require_signature, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id, s.ownerId, share.name, s.description, s.passwordHash, s.expiresAt, s.maxDownloads, s.requireSignature, Date.now());
        for (const f of stored) {
          run('INSERT INTO files (id, share_id, name, size, s3_key) VALUES (?, ?, ?, ?, ?)', f.id, id, f.name, f.size, f.s3_key);
        }
      });
    } catch (e) {
      await Promise.all(stored.map(remove));
      discard(req.params.id);
      throw e;
    }
    discard(req.params.id);
    for (const f of stored) logEvent(req, { action: 'upload', share, file: f.name, bytes: f.size });

    const url = `${appUrl()}/s/${id}`;
    const report = (e) => console.error('Email:', e.message);
    let mailFailed = false;
    if (u.recipients.length) {
      const me = get('SELECT username, email FROM users WHERE id = ?', req.user.id);
      const vars = {
        creator: me.username, creatorEmail: me.email, shareUrl: url, desc: s.description,
        expires: s.expiresAt ? new Date(s.expiresAt).toLocaleString('it-IT') : 'mai',
      };
      const results = await Promise.allSettled(u.recipients.map((to) => sendTemplate('shareRecipients', to, vars)));
      results.filter((r) => r.status === 'rejected').forEach((r) => { mailFailed = true; report(r.reason); });
    }
    if (request?.notify && mailEnabled()) {
      const owner = get('SELECT email FROM users WHERE id = ?', request.owner_id);
      if (owner?.email) sendTemplate('reverseShare', owner.email, { shareUrl: url }).catch(report);
    }
    // chi invia tramite "Richiedi file" non riceve il link: la condivisione è del destinatario
    res.status(201).json(request ? { ok: true } : { id, mailFailed });
  });

  api.delete('/uploads/:id', (req, res) => {
    loadUpload(req);
    discard(req.params.id);
    res.json({ ok: true });
  });
}
