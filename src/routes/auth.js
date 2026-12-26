// Accesso, registrazione, recupero password e social login.
import { get, all, run, transaction } from '../db.js';
import { config } from '../config.js';
import { setting, appUrl, timespanMs } from '../settings.js';
import {
  randomId, sha256, hashPassword, verifyPassword, sign, safeEqual, cookies,
  isBlocked, addFailure, clearFailures,
} from '../security.js';
import { logEvent, clientIp } from '../logs.js';
import { fail, text, isEmail } from '../http.js';
import { mailEnabled, sendTemplate } from '../mail.js';
import { ldapLogin } from '../ldap.js';
import { verifyTotp } from '../totp.js';
import { PROVIDERS, enabledProviders, authorizationUrl, identify, signOutUrl } from '../oauth.js';

export const cookieOptions = (req, extra) =>
  ({ httpOnly: true, sameSite: 'lax', secure: req.secure || setting('general.secureCookies'), ...extra });

export const passwordLoginDisabled = () =>
  !config.allowPasswordLogin && setting('oauth.disablePassword') && enabledProviders().length > 0;

export function validatePassword(p) {
  if (typeof p !== 'string' || p.length < 8 || p.length > 200) {
    fail(400, 'La password deve avere almeno 8 caratteri', 'The password needs at least 8 characters');
  }
  return p;
}

export const validUsername = (u) => /^[\p{L}\p{N}._@-]{2,50}$/u.test(u);

export function checkNewUser(username, email, userId = 0) {
  if (!validUsername(username)) fail(400, 'Nome utente non valido', 'Invalid username');
  if (email && !isEmail(email)) fail(400, 'Email non valida', 'Invalid email');
  if (get('SELECT 1 FROM users WHERE username = ? AND id != ?', username, userId)) {
    fail(409, 'Nome utente già in uso', 'Username already taken');
  }
  if (email && get('SELECT 1 FROM users WHERE lower(email) = lower(?) AND id != ?', email, userId)) {
    fail(409, 'Email già in uso', 'Email already in use');
  }
}

export const insertUser = (username, email, passwordHash, isAdmin, ldapDn = '') => Number(run(
  'INSERT INTO users (username, email, password_hash, is_admin, ldap_dn, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  username, email, passwordHash, isAdmin ? 1 : 0, ldapDn, Date.now()).lastInsertRowid);

function freeUsername(wanted) {
  const base = wanted.replace(/[^\p{L}\p{N}._@-]/gu, '').slice(0, 40).padEnd(2, '_');
  let name = base;
  for (let i = 2; get('SELECT 1 FROM users WHERE username = ?', name); i++) name = `${base}${i}`;
  return name;
}
const freeEmail = (email) =>
  (email && isEmail(email) && !get('SELECT 1 FROM users WHERE lower(email) = lower(?)', email) ? email : '');

function startSession(req, res, user, idToken) {
  const token = randomId(32);
  const age = timespanMs(setting('general.sessionDuration')) || 86400e3;
  run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', sha256(token), user.id, Date.now() + age);
  logEvent(req, { action: 'login', username: user.username, ownerId: user.id });
  res.cookie('session', token, cookieOptions(req, { maxAge: age }));
  if (idToken) res.cookie('id_token', idToken, cookieOptions(req, { maxAge: age, path: '/api/logout' }));
}

function limit(key) {
  if (isBlocked(key)) fail(429, 'Troppi tentativi, riprova tra qualche minuto', 'Too many attempts, try again in a few minutes');
}

// social login in attesa del codice 2FA
const pending = new Map();

export function authRoutes(api) {
  api.post('/login', async (req, res) => {
    const username = text(req.body?.username, 200);
    const password = String(req.body?.password ?? '').slice(0, 200);
    const key = `login:${clientIp(req)}`;
    limit(key);
    const wrong = (userId) => {
      addFailure(key);
      logEvent(req, { action: 'login', outcome: 'fallito', username, ownerId: userId });
      fail(401, 'Credenziali errate', 'Wrong credentials');
    };
    if (passwordLoginDisabled()) fail(403, 'Accesso con password disabilitato', 'Password sign-in is disabled');

    let user = get("SELECT * FROM users WHERE username = ? OR (email != '' AND lower(email) = lower(?))", username, username);
    // LDAP vale solo per utenti nuovi o già LDAP: non può prendere il posto di un account locale
    if (setting('ldap.enabled') && (!user || user.ldap_dn)) {
      let entry = null;
      try { entry = await ldapLogin(username, password); } catch (e) { console.error('LDAP:', e.message); }
      if (!entry) wrong(user?.id);
      if (!user) {
        if (!validUsername(username)) wrong();
        const id = insertUser(username, freeEmail(entry.email), '', entry.isAdmin, entry.dn);
        user = get('SELECT * FROM users WHERE id = ?', id);
      } else if (user.ldap_dn !== entry.dn) {
        wrong(user.id);
      } else if (entry.isAdmin !== null) {
        run('UPDATE users SET is_admin = ? WHERE id = ?', entry.isAdmin ? 1 : 0, user.id);
      }
    } else if (!user || user.ldap_dn || !(await verifyPassword(password, user.password_hash))) {
      wrong(user?.id);
    }

    if (user.totp_enabled) {
      if (!req.body?.totp) return res.json({ totpRequired: true });
      if (!verifyTotp(user.id, user.totp_secret, req.body.totp)) wrong(user.id);
    }
    clearFailures(key);
    startSession(req, res, user);
    res.json({ ok: true });
  });

  api.post('/login/totp', (req, res) => {
    const key = `login:${clientIp(req)}`;
    limit(key);
    const ticket = cookies(req).totp_ticket || '';
    const p = pending.get(ticket);
    if (!p || p.until < Date.now()) fail(401, 'Sessione scaduta, accedi di nuovo', 'Session expired, sign in again');
    const user = get('SELECT * FROM users WHERE id = ?', p.userId);
    if (!user || !verifyTotp(user.id, user.totp_secret, req.body?.totp)) {
      addFailure(key);
      fail(401, 'Codice errato', 'Wrong code');
    }
    pending.delete(ticket);
    res.clearCookie('totp_ticket');
    startSession(req, res, user, p.idToken);
    res.json({ ok: true });
  });

  api.post('/logout', async (req, res) => {
    const c = cookies(req);
    if (c.session) run('DELETE FROM sessions WHERE token_hash = ?', sha256(c.session));
    res.clearCookie('session').clearCookie('id_token', { path: '/api/logout' });
    let redirect = null;
    if (c.id_token && setting('oauth.oidc-signOut')) redirect = await signOutUrl(c.id_token).catch(() => null);
    res.json({ ok: true, redirect });
  });

  api.post('/register', async (req, res) => {
    if (!setting('share.allowRegistration') || passwordLoginDisabled()) {
      fail(403, 'Registrazione non consentita', 'Registration is not allowed');
    }
    const key = `register:${clientIp(req)}`;
    limit(key);
    const username = text(req.body?.username, 50);
    const email = text(req.body?.email, 200);
    if (!email) fail(400, 'Email obbligatoria', 'Email is required');
    const hash = await hashPassword(validatePassword(req.body?.password));
    checkNewUser(username, email);
    addFailure(key); // al massimo 10 registrazioni ogni 15 minuti per IP
    const id = insertUser(username, email, hash, false);
    logEvent(req, { action: 'register', username, ownerId: id });
    startSession(req, res, { id, username });
    res.status(201).json({ ok: true });
  });

  api.post('/forgot-password', (req, res) => {
    if (!mailEnabled()) fail(400, 'Invio email non configurato', 'Email is not configured');
    const key = `forgot:${clientIp(req)}`;
    limit(key);
    addFailure(key);
    const email = text(req.body?.email, 200);
    const user = email && get("SELECT * FROM users WHERE lower(email) = lower(?) AND ldap_dn = ''", email);
    if (user) {
      const token = randomId(32);
      run('INSERT INTO reset_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)', sha256(token), user.id, Date.now() + 3600e3);
      sendTemplate('resetPassword', user.email, { url: `${appUrl()}/reset-password/${token}` })
        .catch((e) => console.error('Email:', e.message));
    }
    res.json({ ok: true }); // stessa risposta anche se l'indirizzo non esiste
  });

  api.post('/reset-password', async (req, res) => {
    const hash = sha256(String(req.body?.token ?? ''));
    const password = await hashPassword(validatePassword(req.body?.password));
    const row = get('SELECT * FROM reset_tokens WHERE token_hash = ? AND expires_at > ?', hash, Date.now());
    if (!row) fail(400, 'Link scaduto o già usato', 'This link expired or was already used');
    transaction(() => {
      run('UPDATE users SET password_hash = ? WHERE id = ?', password, row.user_id);
      run('DELETE FROM reset_tokens WHERE user_id = ?', row.user_id);
      run('DELETE FROM sessions WHERE user_id = ?', row.user_id);
    });
    res.json({ ok: true });
  });

  // ---------- social login ----------
  const provider = (req) => {
    const p = req.params.provider;
    if (!enabledProviders().includes(p)) fail(404, 'Provider non abilitato', 'Provider not enabled');
    return p;
  };

  api.get('/oauth/:provider/start', async (req, res) => {
    const p = provider(req);
    const flow = {
      state: randomId(16), nonce: randomId(16), verifier: randomId(48),
      link: req.query.link && req.user ? req.user.id : 0,
    };
    const value = Buffer.from(JSON.stringify(flow)).toString('base64url');
    res.cookie('oauth', `${value}.${sign(value)}`, cookieOptions(req, { maxAge: 600e3, path: '/api/oauth' }));
    res.redirect(await authorizationUrl(p, flow));
  });

  api.get('/oauth/:provider/callback', async (req, res) => {
    const back = (params) => res.redirect(`/login?${new URLSearchParams(params)}`);
    try {
      const p = provider(req);
      const [value = '', signature = ''] = (cookies(req).oauth || '').split('.');
      res.clearCookie('oauth', { path: '/api/oauth' });
      const flow = safeEqual(signature, sign(value)) && JSON.parse(Buffer.from(value, 'base64url').toString());
      if (!flow || req.query.state !== flow.state || !req.query.code) {
        fail(400, 'Accesso interrotto, riprova', 'Sign-in interrupted, try again');
      }
      const id = await identify(p, String(req.query.code), flow);
      const linked = get(
        'SELECT u.* FROM identities i JOIN users u ON u.id = i.user_id WHERE i.provider = ? AND i.subject = ?', p, id.subject);

      if (flow.link) {
        if (req.user?.id !== flow.link) fail(400, 'Accesso interrotto, riprova', 'Sign-in interrupted, try again');
        if (linked && linked.id !== flow.link) {
          fail(409, 'Account già collegato a un altro utente', 'Account already linked to another user');
        }
        run('INSERT OR REPLACE INTO identities (provider, subject, user_id, label) VALUES (?, ?, ?, ?)',
          p, id.subject, flow.link, id.username);
        return res.redirect('/settings/account');
      }

      let user = linked;
      if (!user) {
        if (!setting('oauth.allowRegistration')) {
          fail(403, `Nessun account collegato a ${PROVIDERS[p]}`, `No account is linked to ${PROVIDERS[p]}`);
        }
        // niente collegamento automatico per email: l'email di un account locale non è verificata
        if (id.email && get('SELECT 1 FROM users WHERE lower(email) = lower(?)', id.email)) {
          fail(409, 'Esiste già un account con questa email: accedi e collegalo dalle impostazioni',
            'An account with this email exists: sign in and link it from settings');
        }
        const userId = insertUser(freeUsername(id.username), freeEmail(id.email), '', id.isAdmin);
        run('INSERT INTO identities (provider, subject, user_id, label) VALUES (?, ?, ?, ?)', p, id.subject, userId, id.username);
        user = get('SELECT * FROM users WHERE id = ?', userId);
      } else if (id.isAdmin !== null) {
        run('UPDATE users SET is_admin = ? WHERE id = ?', id.isAdmin ? 1 : 0, user.id);
      }
      if (user.totp_enabled && !setting('oauth.ignoreTotp')) {
        const ticket = randomId(32);
        pending.set(ticket, { userId: user.id, until: Date.now() + 300e3, idToken: id.idToken });
        res.cookie('totp_ticket', ticket, cookieOptions(req, { maxAge: 300e3 }));
        return back({ totp: '1' });
      }
      startSession(req, res, user, p === 'oidc' ? id.idToken : null);
      res.redirect('/');
    } catch (e) {
      if (!e.status) console.error('OAuth:', e.message);
      const en = cookies(req).lang === 'en';
      back({ error: e.status ? (en ? e.en : e.message) : (en ? 'Social sign-in failed' : 'Social login non riuscito') });
    }
  });
}

export const identitiesOf = (userId) => all('SELECT provider, label FROM identities WHERE user_id = ?', userId);
