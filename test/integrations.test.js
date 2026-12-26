// SMTP, S3 e OpenID Connect contro piccoli server finti.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { startApp } from './helpers.js';

const app = await startApp();
const { call, cookieOf, login, upload, base } = app;

const mails = [];
const smtp = net.createServer((socket) => {
  let data = null;
  let buffer = '';
  socket.write('220 test\r\n');
  socket.on('data', (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      if (data !== null) {
        if (line === '.') { mails.push(data); data = null; socket.write('250 ok\r\n'); } else data += `${line}\n`;
      } else if (/^DATA/i.test(line)) { data = ''; socket.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
      else socket.write('250 ok\r\n');
    }
  });
});

const objects = new Map();
const s3 = http.createServer((req, res) => {
  const key = req.url.split('?')[0];
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.method === 'PUT') { objects.set(key, Buffer.concat(chunks)); res.setHeader('ETag', '"x"'); return res.end(); }
    if (req.method === 'DELETE') { objects.delete(key); res.statusCode = 204; return res.end(); }
    res.end(objects.get(key));
  });
});

let claims;
const oidc = http.createServer((req, res) => {
  const issuer = `http://127.0.0.1:${oidc.address().port}`;
  const send = (body) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
  if (req.url === '/.well-known/openid-configuration') {
    return send({ issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token` });
  }
  const payload = Buffer.from(JSON.stringify({ iss: issuer, aud: 'client', exp: Date.now() / 1000 + 60, ...claims })).toString('base64url');
  send({ access_token: 'a', id_token: `x.${payload}.y` });
});

for (const server of [smtp, s3, oidc]) await new Promise((r) => server.listen(0, '127.0.0.1', r));
after(() => { app.close(); smtp.close(); s3.close(); oidc.close(); });

const admin = { cookie: await login() };
const config = async (category, json) => {
  const res = await call(`/api/admin/config/${category}`, { method: 'PUT', headers: admin, json });
  assert.equal(res.status, 200, await res.text());
};
const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 20)); };

test('SMTP: invio ai destinatari, recupero password, invito', async () => {
  await config('general', { appUrl: base });
  await config('smtp', { enabled: true, host: '127.0.0.1', port: smtp.address().port, email: 'noreply@example.com' });
  await config('email', { enableShareEmailRecipients: true });
  const res = await upload([['a.txt', 'ciao']], { recipients: ['dest@example.com'] }, admin);
  assert.equal((await res.json()).mailFailed, false);
  assert.match(mails.at(-1), /To: dest@example\.com/);

  await call('/api/account', { method: 'PUT', headers: admin, json: { username: 'admin', email: 'admin@example.com' } });
  const before = mails.length;
  await call('/api/forgot-password', { method: 'POST', json: { email: 'admin@example.com' } });
  await until(() => mails.length > before);
  const text = mails.at(-1).replace(/=\n/g, '');
  const token = text.match(/reset-password\/([\w-]+)/)[1];
  const reset = () => call('/api/reset-password', { method: 'POST', json: { token, password: 'nuova-password-1' } });
  assert.equal((await reset()).status, 200);
  assert.equal((await reset()).status, 400, 'il link vale una volta');
  admin.cookie = await login('admin', 'nuova-password-1');

  const invite = await call('/api/users', { method: 'POST', headers: admin, json: { username: 'anna', email: 'anna@example.com' } });
  assert.equal((await invite.json()).invited, true);
});

test('S3: caricamento, download, zip ed eliminazione', async () => {
  await config('s3', { enabled: true, endpoint: `http://127.0.0.1:${s3.address().port}`, bucketName: 'b', bucketPath: 'p', key: 'k', secret: 's', useChecksum: false });
  const { id } = await (await upload([['s3.txt', 'su s3']], {}, admin)).json();
  assert.equal(objects.size, 1);
  assert.match([...objects.keys()][0], new RegExp(`^/b/p/${id}/`));
  const share = await (await call(`/api/shares/${id}`)).json();
  assert.equal(await (await call(`/api/shares/${id}/files/${share.files[0].id}`)).text(), 'su s3');
  const zip = Buffer.from(await (await call(`/api/shares/${id}/zip`)).arrayBuffer());
  assert.ok(zip.includes('s3.txt'));
  await call(`/api/shares/${id}`, { method: 'DELETE', headers: admin });
  assert.equal(objects.size, 0);
  await config('s3', { enabled: false });
});

test('OpenID Connect: registrazione, nessun aggancio per email, ruoli', async () => {
  await config('oauth', {
    'oidc-enabled': true, 'oidc-clientId': 'client', 'oidc-clientSecret': 's', allowRegistration: true,
    'oidc-discoveryUri': `http://127.0.0.1:${oidc.address().port}/.well-known/openid-configuration`,
  });
  const signIn = async (extra, { nonce } = {}) => {
    const start = await call('/api/oauth/oidc/start');
    const cookie = cookieOf(start, 'oauth');
    const url = new URL(start.headers.get('location'));
    claims = { nonce: nonce ?? url.searchParams.get('nonce'), ...extra };
    return call(`/api/oauth/oidc/callback?code=c&state=${url.searchParams.get('state')}`, { headers: { cookie } });
  };
  const ok = await signIn({ sub: '1', preferred_username: 'luca', email: 'luca@example.com' });
  assert.equal(ok.headers.get('location'), '/');
  const me = await (await call('/api/me', { headers: { cookie: cookieOf(ok) } })).json();
  assert.deepEqual(me.user, { username: 'luca', isAdmin: false });

  const clash = await signIn({ sub: '2', preferred_username: 'x', email: 'admin@example.com' });
  assert.match(clash.headers.get('location'), /^\/login\?error=/);
  assert.equal(cookieOf(clash), undefined);
  const replay = await signIn({ sub: '1' }, { nonce: 'vecchio' });
  assert.match(replay.headers.get('location'), /error=/);

  await config('oauth', { 'oidc-rolePath': 'roles', 'oidc-roleGeneralAccess': 'staff' });
  assert.match((await signIn({ sub: '1', roles: [] })).headers.get('location'), /error=/);
  assert.equal((await signIn({ sub: '1', roles: ['staff'] })).headers.get('location'), '/');
});
