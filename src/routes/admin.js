// Utenti e configurazione del sito (solo amministratori).
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { get, all, run, transaction } from '../db.js';
import { config } from '../config.js';
import { categories, setting, validate, save, appUrl } from '../settings.js';
import { randomId, hashPassword } from '../security.js';
import { fail, text, isEmail } from '../http.js';
import { mailEnabled, sendMail, sendTemplate } from '../mail.js';
import { redirectUri, PROVIDERS } from '../oauth.js';
import { deleteUser, isLastAdmin } from '../shares.js';
import { checkNewUser, validatePassword, insertUser, identitiesOf } from './auth.js';

export const logoFile = path.join(config.dataDir, 'logo.png');

// Impedisce configurazioni che non funzionerebbero o che chiuderebbero fuori l'amministratore.
function checkCategory(req, category, next) {
  const val = (name) => (name in next ? next[name] : String(setting(`${category}.${name}`)));
  const on = (name) => val(name) === 'true';
  const need = (names, it, en) => { if (names.some((n) => !val(n))) fail(400, it, en); };

  if (category === 'general') {
    need(['appName', 'appUrl'], 'Nome e URL dell’app sono obbligatori', 'App name and URL are required');
    if (on('secureCookies') && !req.secure) {
      fail(400, 'Per attivare i cookie sicuri apri il sito in HTTPS', 'Open the site over HTTPS to enable secure cookies');
    }
  }
  if (category === 'email' && on('enableShareEmailRecipients') && !mailEnabled()) {
    fail(400, 'Configura prima SMTP', 'Configure SMTP first');
  }
  if (category === 'smtp' && on('enabled')) need(['host', 'email'], 'Servono host ed email mittente', 'Host and sender email are required');
  if (category === 'ldap' && on('enabled')) need(['url', 'searchBase', 'searchQuery'], 'Servono URL, base utenti e ricerca', 'URL, user base and query are required');
  if (category === 's3' && on('enabled')) need(['bucketName', 'key', 'secret'], 'Servono bucket, chiave e chiave segreta', 'Bucket, access key and secret key are required');
  if (category === 'cache' && on('redis-enabled')) need(['redis-url'], 'Manca l’URL di Redis', 'Redis URL is missing');
  if (category === 'oauth' && on('disablePassword')) {
    const linked = identitiesOf(req.user.id).some((i) => on(`${i.provider}-enabled`) && val(`${i.provider}-clientId`));
    if (!linked) fail(400, 'Collega prima il tuo account a un provider attivo', 'Link your account to an enabled provider first');
  }
}

export function adminRoutes(api, requireAdmin) {
  api.get('/admin/config/:category', requireAdmin, (req, res) => {
    const cat = categories[req.params.category];
    if (!cat) fail(404, 'Categoria inesistente', 'Unknown category');
    res.json({
      title: cat.title,
      fields: Object.entries(cat.fields).map(([name, def]) => {
        const value = setting(`${req.params.category}.${name}`);
        return {
          name, type: def.type, label: def.label, desc: def.desc,
          ...(def.obscured ? { obscured: true, hasValue: !!value, value: '' } : { value }),
        };
      }),
      redirectUris: req.params.category === 'oauth'
        ? Object.entries(PROVIDERS).map(([id, name]) => ({ name, url: redirectUri(id) })) : undefined,
      hasLogo: req.params.category === 'general' ? fs.existsSync(logoFile) : undefined,
    });
  });

  api.put('/admin/config/:category', requireAdmin, (req, res) => {
    const category = req.params.category;
    if (!categories[category]) fail(404, 'Categoria inesistente', 'Unknown category');
    const next = {};
    for (const [name, value] of Object.entries(req.body || {})) {
      const clean = validate(`${category}.${name}`, value);
      if (clean === null) {
        const label = categories[category].fields[name]?.label || [name, name];
        fail(400, `Valore non valido: ${label[0]}`, `Invalid value: ${label[1]}`);
      }
      next[name] = clean;
    }
    checkCategory(req, category, next);
    transaction(() => Object.entries(next).forEach(([name, value]) => save(`${category}.${name}`, value)));
    res.json({ ok: true });
  });

  api.post('/admin/smtp/test', requireAdmin, async (req, res) => {
    const to = text(req.body?.to, 200);
    if (!isEmail(to)) fail(400, 'Email non valida', 'Invalid email');
    if (!mailEnabled()) fail(400, 'Abilita e salva SMTP prima della prova', 'Enable and save SMTP before testing');
    try {
      await sendMail(to, `${setting('general.appName')}: email di prova`, 'La configurazione SMTP funziona.');
    } catch (e) {
      fail(400, `Invio non riuscito: ${e.message}`, `Sending failed: ${e.message}`);
    }
    res.json({ ok: true });
  });

  api.put('/admin/logo', requireAdmin, express.raw({ type: 'image/png', limit: '1mb' }), (req, res) => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (!Buffer.isBuffer(req.body) || !req.body.subarray(0, 8).equals(png)) {
      fail(400, 'Il logo deve essere un PNG (max 1 MB)', 'The logo must be a PNG (max 1 MB)');
    }
    fs.writeFileSync(logoFile, req.body);
    res.json({ ok: true });
  });
  api.delete('/admin/logo', requireAdmin, (req, res) => {
    fs.rmSync(logoFile, { force: true });
    res.json({ ok: true });
  });

  // ---------- utenti ----------
  api.get('/users', requireAdmin, (req, res) => {
    res.json(all('SELECT id, username, email, is_admin, totp_enabled, ldap_dn != \'\' AS is_ldap FROM users ORDER BY username'));
  });

  api.post('/users', requireAdmin, async (req, res) => {
    const username = text(req.body?.username, 50);
    const email = text(req.body?.email, 200);
    const invite = !req.body?.password;
    if (invite && !(email && mailEnabled())) {
      fail(400, 'Senza password serve un’email e SMTP attivo per l’invito', 'Without a password, an email and SMTP are needed for the invite');
    }
    const password = invite ? randomId(12) : validatePassword(req.body.password);
    const hash = await hashPassword(password);
    checkNewUser(username, email);
    const id = insertUser(username, email, hash, req.body?.isAdmin);
    if (invite) {
      try {
        await sendTemplate('invite', email, { url: appUrl(), email, password });
      } catch (e) {
        run('DELETE FROM users WHERE id = ?', id);
        fail(400, `Invito non inviato: ${e.message}`, `Invite not sent: ${e.message}`);
      }
    }
    res.status(201).json({ ok: true, invited: invite });
  });

  api.patch('/users/:id', requireAdmin, async (req, res) => {
    const user = get('SELECT * FROM users WHERE id = ?', Number(req.params.id));
    if (!user) fail(404, 'Utente inesistente', 'User not found');
    const { isAdmin, password, disableTotp } = req.body || {};
    if (isAdmin === false && isLastAdmin(user.id)) fail(400, 'È l’unico amministratore', 'This is the only administrator');
    if (typeof isAdmin === 'boolean') run('UPDATE users SET is_admin = ? WHERE id = ?', isAdmin ? 1 : 0, user.id);
    if (password) {
      run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(validatePassword(password)), user.id);
      run('DELETE FROM sessions WHERE user_id = ? AND user_id != ?', user.id, req.user.id);
    }
    if (disableTotp) run("UPDATE users SET totp_enabled = 0, totp_secret = '' WHERE id = ?", user.id);
    res.json({ ok: true });
  });

  api.delete('/users/:id', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (id === req.user.id) fail(400, 'Non puoi eliminare te stesso da qui', 'You cannot delete yourself here');
    await deleteUser(id);
    res.json({ ok: true });
  });
}
