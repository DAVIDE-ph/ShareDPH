// "Il mio account".
import QRCode from 'qrcode';
import { get, run } from '../db.js';
import { setting } from '../settings.js';
import { sha256, hashPassword, verifyPassword, cookies, isBlocked, addFailure, clearFailures } from '../security.js';
import { fail, text } from '../http.js';
import { ldapLogin } from '../ldap.js';
import { newSecret, verifyTotp, otpauthUrl } from '../totp.js';
import { enabledProviders } from '../oauth.js';
import { deleteUser, isLastAdmin } from '../shares.js';
import { checkNewUser, validatePassword, identitiesOf, passwordLoginDisabled } from './auth.js';

const me = (req) => get('SELECT * FROM users WHERE id = ?', req.user.id);

// Richiede di nuovo la password per le operazioni delicate.
async function confirmPassword(user, password) {
  const key = `confirm:${user.id}`;
  if (isBlocked(key)) fail(429, 'Troppi tentativi, riprova tra qualche minuto', 'Too many attempts, try again in a few minutes');
  let ok = true; // account solo social: non ha una password da chiedere
  if (user.ldap_dn) ok = !!(await ldapLogin(user.username, String(password ?? '')).catch(() => null));
  else if (user.password_hash) ok = await verifyPassword(password ?? '', user.password_hash);
  if (!ok) {
    addFailure(key);
    fail(400, 'Password errata', 'Wrong password');
  }
  clearFailures(key);
}

export function accountRoutes(api, requireUser) {
  api.get('/account', requireUser, (req, res) => {
    const u = me(req);
    res.json({
      username: u.username, email: u.email, isLdap: !!u.ldap_dn, hasPassword: !!u.password_hash,
      totpEnabled: !!u.totp_enabled, identities: identitiesOf(u.id), providers: enabledProviders(),
    });
  });

  api.put('/account', requireUser, (req, res) => {
    const u = me(req);
    const username = u.ldap_dn ? u.username : text(req.body?.username, 50);
    const email = text(req.body?.email, 200);
    checkNewUser(username, email, u.id);
    run('UPDATE users SET username = ?, email = ? WHERE id = ?', username, email, u.id);
    res.json({ ok: true });
  });

  api.post('/account/password', requireUser, async (req, res) => {
    const u = me(req);
    if (u.ldap_dn) fail(400, 'La password si cambia sul server LDAP', 'Change the password on the LDAP server');
    await confirmPassword(u, req.body?.current);
    const hash = await hashPassword(validatePassword(req.body?.next));
    run('UPDATE users SET password_hash = ? WHERE id = ?', hash, u.id);
    run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', u.id, sha256(cookies(req).session));
    run('DELETE FROM reset_tokens WHERE user_id = ?', u.id);
    res.json({ ok: true });
  });

  api.post('/account/totp/start', requireUser, async (req, res) => {
    const u = me(req);
    if (u.totp_enabled) fail(400, 'La verifica in due passaggi è già attiva', 'Two-factor authentication is already on');
    await confirmPassword(u, req.body?.password);
    const secret = newSecret();
    run('UPDATE users SET totp_secret = ? WHERE id = ?', secret, u.id);
    const url = otpauthUrl(setting('general.appName'), u.username, secret);
    res.json({ secret, qr: await QRCode.toDataURL(url, { margin: 2, width: 220 }) });
  });

  api.post('/account/totp/enable', requireUser, (req, res) => {
    const u = me(req);
    if (!u.totp_secret || !verifyTotp(u.id, u.totp_secret, req.body?.code)) fail(400, 'Codice errato', 'Wrong code');
    run('UPDATE users SET totp_enabled = 1 WHERE id = ?', u.id);
    res.json({ ok: true });
  });

  api.post('/account/totp/disable', requireUser, async (req, res) => {
    const u = me(req);
    await confirmPassword(u, req.body?.password);
    if (!verifyTotp(u.id, u.totp_secret, req.body?.code)) fail(400, 'Codice errato', 'Wrong code');
    run("UPDATE users SET totp_enabled = 0, totp_secret = '' WHERE id = ?", u.id);
    res.json({ ok: true });
  });

  api.delete('/account/identities/:provider', requireUser, (req, res) => {
    const u = me(req);
    const left = identitiesOf(u.id).filter((i) => i.provider !== req.params.provider);
    const usable = left.some((i) => enabledProviders().includes(i.provider));
    if ((!u.password_hash && !u.ldap_dn && !left.length) || (passwordLoginDisabled() && !usable)) {
      fail(400, 'Resteresti senza un modo per accedere', 'You would have no way left to sign in');
    }
    run('DELETE FROM identities WHERE user_id = ? AND provider = ?', u.id, req.params.provider);
    res.json({ ok: true });
  });

  api.delete('/account', requireUser, async (req, res) => {
    const u = me(req);
    if (isLastAdmin(u.id)) fail(400, 'Sei l’unico amministratore', 'You are the only administrator');
    await confirmPassword(u, req.body?.password);
    await deleteUser(u.id);
    res.clearCookie('session').json({ ok: true });
  });
}
