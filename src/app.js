import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { get, all, run } from './db.js';
import { config } from './config.js';
import { setting, timespanMs } from './settings.js';
import { randomId, sha256, hashPassword, cookies } from './security.js';
import { HttpError } from './http.js';
import { mailEnabled } from './mail.js';
import { enabledProviders, PROVIDERS } from './oauth.js';
import { deleteShare } from './shares.js';
import { authRoutes, passwordLoginDisabled, insertUser } from './routes/auth.js';
import { accountRoutes } from './routes/account.js';
import { adminRoutes, logoFile } from './routes/admin.js';
import { shareRoutes } from './routes/shares.js';
import { uploadRoutes } from './routes/uploads.js';
import { logRoutes } from './routes/logs.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

export async function ensureAdmin() {
  if (get('SELECT 1 FROM users LIMIT 1')) return;
  const password = config.adminPassword || randomId(12);
  insertUser(config.adminUser, '', await hashPassword(password), true);
  if (config.adminPassword) console.log(`Creato l'amministratore "${config.adminUser}".`);
  else console.log(`Creato l'amministratore "${config.adminUser}" con password: ${password}  (cambiala al primo accesso)`);
}

export async function cleanup() {
  const now = Date.now();
  for (const s of all('SELECT id FROM shares WHERE expires_at IS NOT NULL AND expires_at < ?', now)) await deleteShare(s.id);
  run('DELETE FROM sessions WHERE expires_at < ?', now);
  run('DELETE FROM reset_tokens WHERE expires_at < ?', now);
  if (config.logRetentionDays) {
    const limit = now - config.logRetentionDays * 86400000;
    run('DELETE FROM logs WHERE ts < ?', limit);
    run('DELETE FROM signatures WHERE ts < ?', limit);
  }
}

function loadUser(req, res, next) {
  const token = cookies(req).session;
  if (token) {
    req.user = get(
      `SELECT u.id, u.username, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`, sha256(token), Date.now());
  }
  next();
}
const requireUser = (req, res, next) =>
  (req.user ? next() : next(new HttpError(401, 'Accesso richiesto', 'Sign-in required')));
const requireAdmin = (req, res, next) =>
  (req.user?.is_admin ? next() : next(new HttpError(403, 'Riservato agli amministratori', 'Administrators only')));

// Ciò che la pagina deve sapere per disegnarsi (nessun segreto).
function publicInfo(req) {
  const legal = setting('legal.enabled') && {
    imprintText: setting('legal.imprintText'),
    imprintUrl: setting('legal.imprintUrl'),
    privacyPolicyText: setting('legal.privacyPolicyText'),
    privacyPolicyUrl: setting('legal.privacyPolicyUrl'),
  };
  return {
    appName: setting('general.appName'),
    hasLogo: fs.existsSync(logoFile),
    showHomePage: setting('general.showHomePage'),
    allowRegistration: setting('share.allowRegistration') && !passwordLoginDisabled(),
    allowUnauthenticatedShares: setting('share.allowUnauthenticatedShares'),
    passwordLogin: !passwordLoginDisabled(),
    providers: enabledProviders().map((id) => ({ id, name: PROVIDERS[id] })),
    mail: mailEnabled(),
    emailRecipients: mailEnabled() && setting('email.enableShareEmailRecipients'),
    maxSize: setting('share.maxSize'),
    maxExpirationHours: Math.floor(timespanMs(setting('share.maxExpiration')) / 3600e3),
    autoOpenShareModal: setting('share.autoOpenShareModal'),
    legal: legal || null,
    user: req.user ? { username: req.user.username, isAdmin: !!req.user.is_admin } : null,
  };
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    });
    next();
  });

  app.get('/health', (req, res) => res.json({ ok: true }));

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // protezione CSRF: le richieste di modifica devono arrivare dalla nostra pagina
    if (!['GET', 'HEAD'].includes(req.method) && req.get('x-requested-with') !== 'share') {
      return next(new HttpError(403, 'Richiesta non valida', 'Invalid request'));
    }
    next();
  });
  api.use(express.json({ limit: '200kb' }), loadUser);

  api.get('/me', (req, res) => res.json(publicInfo(req)));
  authRoutes(api);
  accountRoutes(api, requireUser);
  adminRoutes(api, requireAdmin);
  shareRoutes(api, requireUser);
  uploadRoutes(api);
  logRoutes(api, requireUser);
  api.use((req, res, next) => next(new HttpError(404, 'Non trovato', 'Not found')));

  app.use('/api', api);
  app.get('/logo', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(fs.existsSync(logoFile) ? logoFile : path.join(publicDir, 'icon.svg'), { dotfiles: 'allow' });
  });
  app.use(express.static(publicDir, { index: false }));
  app.get('/{*path}', (req, res) => res.sendFile(path.join(publicDir, 'index.html')));

  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    if (res.headersSent) return res.destroy();
    const en = req.get('x-lang') === 'en';
    res.status(status).json({
      error: status >= 500 ? (en ? 'Server error' : 'Errore del server') : (en && err.en) || err.message,
    });
  });

  return app;
}
