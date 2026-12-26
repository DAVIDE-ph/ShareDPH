import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

const app = await startApp();
const { call, cookieOf, login, upload } = app;
after(app.close);

test('per caricare serve l’accesso, per scaricare no', async () => {
  assert.equal((await upload([['a.txt', 'x']])).status, 401);
  const session = await login();
  const res = await upload([['città.txt', 'ciao mondo'], ['b.txt', 'secondo'], ['vuoto', '']],
    { link: 'prova', password: 'segreta', maxDownloads: 2 }, { cookie: session });
  assert.equal(res.status, 201);

  assert.deepEqual(await (await call('/api/shares/prova')).json(), { locked: true });
  assert.equal((await call('/api/shares/prova/zip')).status, 401);
  assert.equal((await call('/api/shares/prova/unlock', { method: 'POST', json: { password: 'no' } })).status, 401);
  const unlock = await call('/api/shares/prova/unlock', { method: 'POST', json: { password: 'segreta' } });
  const cookie = cookieOf(unlock, 'share_prova');
  const share = await (await call('/api/shares/prova', { headers: { cookie } })).json();
  const file = share.files.find((f) => f.name === 'città.txt');

  const download = await call(`/api/shares/prova/files/${file.id}`, { headers: { cookie } });
  assert.match(download.headers.get('content-disposition'), /attachment/);
  assert.equal(await download.text(), 'ciao mondo');
  const zip = Buffer.from(await (await call('/api/shares/prova/zip', { headers: { cookie } })).arrayBuffer());
  assert.equal(zip.subarray(0, 2).toString(), 'PK');
  assert.ok(zip.includes('b.txt'));
  assert.equal((await call('/api/shares/prova/zip', { headers: { cookie } })).status, 410);

  const logs = await (await call('/api/logs?share=prova', { headers: { cookie: session } })).json();
  const done = logs.rows.find((r) => r.action === 'download');
  assert.equal(done.outcome, 'completato');
  assert.equal(done.bytes, Buffer.byteLength('ciao mondo'));
  assert.equal(done.ip, '127.0.0.1');
  assert.equal(done.browser, 'Chrome 140');
  assert.ok(logs.rows.some((r) => r.outcome === 'password errata'));

  assert.equal((await call('/api/shares/prova', { method: 'DELETE', headers: { cookie: session } })).status, 200);
  assert.equal((await call('/api/shares/prova')).status, 404);
});

test('blocchi: offset sbagliato, blocco troppo grande, upload incompleto', async () => {
  const cookie = await login();
  const init = await call('/api/uploads', { method: 'POST', headers: { cookie }, json: { files: [{ name: 'a', size: 4 }] } });
  const { uploadId } = await init.json();
  const put = (offset, body) => call(`/api/uploads/${uploadId}/0?offset=${offset}`, { method: 'PUT', headers: { cookie }, body });
  assert.equal((await put(2, 'ab')).status, 409);
  assert.equal((await put(0, 'troppo lungo')).status, 400);
  assert.equal((await put(0, 'ab')).status, 200);
  assert.equal((await call(`/api/uploads/${uploadId}/complete`, { method: 'POST', headers: { cookie } })).status, 400);
  // un altro visitatore non può scrivere nello stesso upload
  assert.equal((await call(`/api/uploads/${uploadId}/0?offset=2`, { method: 'PUT', body: 'cd' })).status, 404);
  assert.equal((await put(2, 'cd')).status, 200);
  const res = await call(`/api/uploads/${uploadId}/complete`, { method: 'POST', headers: { cookie } });
  const { id } = await res.json();
  const share = await (await call(`/api/shares/${id}`)).json();
  assert.equal(await (await call(`/api/shares/${id}/files/${share.files[0].id}`)).text(), 'abcd');
});

test('richiesta file: di default serve l’accesso, poi gli ospiti se abilitati; CSRF rifiutato', async () => {
  const session = await login();
  const headers = { cookie: session };
  const { id } = await (await call('/api/requests', { method: 'POST', json: { name: 'Documenti' }, headers })).json();
  assert.equal((await upload([['x.txt', 'x']], { requestId: id })).status, 401);
  assert.equal((await call('/api/admin/config/share', { method: 'PUT', headers, json: { allowGuestUploads: true } })).status, 200);
  assert.equal((await upload([['x.txt', 'x']], { requestId: id })).status, 201);
  assert.equal((await upload([['x.txt', 'x']], { requestId: id })).status, 404);
  assert.equal((await call('/api/requests', { method: 'POST', json: {}, headers: { ...headers, 'x-requested-with': '' } })).status, 403);
});

test('configurazione: validazione, segreti nascosti, scadenza e dimensione massime', async () => {
  const headers = { cookie: await login() };
  const put = (cat, json) => call(`/api/admin/config/${cat}`, { method: 'PUT', headers, json });
  assert.equal((await put('share', { zipCompressionLevel: 12 })).status, 400);
  assert.equal((await put('share', { nonEsiste: 1 })).status, 400);
  assert.equal((await put('general', { secureCookies: true })).status, 400, 'non in HTTP');
  assert.equal((await put('oauth', { disablePassword: true })).status, 400);
  assert.equal((await put('smtp', { password: 'molto-segreta' })).status, 200);
  const smtp = await (await call('/api/admin/config/smtp', { headers })).text();
  assert.ok(!smtp.includes('molto-segreta'));
  assert.ok(!(await (await call('/api/me')).text()).includes('molto-segreta'));
  assert.equal((await call('/api/admin/config/smtp')).status, 403);

  await put('share', { maxExpiration: '1 days', maxSize: 5 });
  assert.equal((await upload([['a', '1']], { expiresHours: '' }, headers)).status, 400);
  assert.equal((await upload([['a', '123456']], { expiresHours: 1 }, headers)).status, 413);
  assert.equal((await upload([['a', '1']], { expiresHours: 1 }, headers)).status, 201);
  await put('share', { maxExpiration: '0 days', maxSize: 1000000, allowUnauthenticatedShares: true });
  assert.equal((await upload([['anonimo', '1']])).status, 201);
  await put('share', { allowUnauthenticatedShares: false });

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
  const logo = (body) => call('/api/admin/logo', { method: 'PUT', headers: { ...headers, 'content-type': 'image/png' }, body });
  assert.equal((await logo('<svg/>')).status, 400);
  assert.equal((await logo(png)).status, 200);
});

test('account: email, registrazione, 2FA, eliminazione', async () => {
  const admin = { cookie: await login() };
  const post = (url, json, headers = {}) => call(url, { method: 'POST', json, headers });
  const account = { username: 'mario', email: 'mario@example.com', password: 'password-mario' };
  assert.equal((await post('/api/register', account)).status, 403);
  await call('/api/admin/config/share', { method: 'PUT', headers: admin, json: { allowRegistration: true } });
  const registered = await post('/api/register', account);
  assert.equal(registered.status, 201);
  const headers = { cookie: cookieOf(registered) };
  assert.equal((await call('/api/users', { headers })).status, 403);
  assert.equal((await call('/api/account', { method: 'PUT', headers, json: { username: 'admin', email: '' } })).status, 409);
  assert.ok(await login('MARIO@example.com', 'password-mario'), 'accesso anche con l’email');

  const { codeAt } = await import('../src/totp.js');
  const { secret } = await (await post('/api/account/totp/start', { password: 'password-mario' }, headers)).json();
  const step = () => Math.floor(Date.now() / 30000);
  assert.equal((await post('/api/account/totp/enable', { code: codeAt(secret, step() - 1) }, headers)).status, 200);
  const credentials = { username: 'mario', password: 'password-mario' };
  assert.deepEqual(await (await post('/api/login', credentials)).json(), { totpRequired: true });
  assert.equal((await post('/api/login', { ...credentials, totp: '000000' })).status, 401);
  assert.equal((await post('/api/login', { ...credentials, totp: codeAt(secret, step()) })).status, 200);

  const remove = (password, h) => call('/api/account', { method: 'DELETE', headers: h, json: { password } });
  assert.equal((await remove('sbagliata', headers)).status, 400);
  assert.equal((await remove('password-mario', headers)).status, 200);
  assert.equal((await remove('test-password-123', admin)).status, 400, 'ultimo amministratore');
});

test('firma obbligatoria prima del download e lista di chi ha scaricato', async () => {
  const owner = { cookie: await login() };
  const { id } = await (await upload([['doc.txt', 'riservato']], { requireSignature: 'on', maxDownloads: 5 }, owner)).json();
  const page = await (await call(`/api/shares/${id}`)).json();
  assert.equal(page.signRequired, true);
  const url = `/api/shares/${id}/files/${page.files[0].id}`;
  assert.equal((await call(url)).status, 403);
  assert.equal((await call(`/api/shares/${id}/zip`)).status, 403);

  const png = `data:image/png;base64,${Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200)]).toString('base64')}`;
  const signIt = (json) => call(`/api/shares/${id}/sign`, { method: 'POST', json });
  assert.equal((await signIt({ firstName: 'Mario', lastName: '', signature: png })).status, 400);
  assert.equal((await signIt({ firstName: 'Mario', lastName: 'Rossi', signature: 'ciao' })).status, 400);
  const signed = await signIt({ firstName: 'Mario', lastName: 'Rossi', signature: png });
  assert.equal(signed.status, 201);
  const cookie = cookieOf(signed, `sign_${id}`);
  assert.equal((await call(url, { headers: { cookie: `sign_${id}=999.falso` } })).status, 403);
  assert.equal(await (await call(url, { headers: { cookie } })).text(), 'riservato');

  const rows = await (await call(`/api/shares/${id}/downloads`, { headers: owner })).json();
  const download = rows.find((r) => r.action === 'download' && r.outcome === 'completato');
  assert.equal(download.signer, 'Mario Rossi');
  assert.equal((await call(`/api/signatures/${download.signature_id}`, { headers: owner })).headers.get('content-type'), 'image/png');
  assert.equal((await call(`/api/signatures/${download.signature_id}`)).status, 401);
  assert.equal((await call(`/api/shares/${id}/downloads`)).status, 401);
});
