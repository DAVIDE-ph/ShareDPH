import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
export const PASSWORD = 'test-password-123';

export async function startApp(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'share-test-'))) {
  process.env.DATA_DIR = dir;
  process.env.ADMIN_PASSWORD = PASSWORD;
  const { createApp, ensureAdmin } = await import('../src/app.js');
  await ensureAdmin();
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = (url, { headers, json, ...opts } = {}) => fetch(base + url, {
    redirect: 'manual',
    ...opts,
    headers: { 'user-agent': UA, 'x-requested-with': 'share', ...(json && { 'content-type': 'application/json' }), ...headers },
    body: json ? JSON.stringify(json) : opts.body,
  });
  const cookieOf = (res, name = 'session') => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0];
  const login = async (username = 'admin', password = PASSWORD) =>
    cookieOf(await call('/api/login', { method: 'POST', json: { username, password } }));

  // upload a blocchi completo; restituisce la risposta finale
  const upload = async (files, options = {}, headers = {}) => {
    const init = await call('/api/uploads', {
      method: 'POST', headers, json: { ...options, files: files.map(([name, data]) => ({ name, size: Buffer.byteLength(data) })) },
    });
    if (init.status !== 201) return init;
    const { uploadId, chunkSize } = await init.json();
    for (const [i, [, data]] of files.entries()) {
      const buffer = Buffer.from(data);
      for (let offset = 0; offset < buffer.length; offset += chunkSize) {
        const res = await call(`/api/uploads/${uploadId}/${i}?offset=${offset}`, {
          method: 'PUT', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: buffer.subarray(offset, offset + chunkSize),
        });
        if (res.status !== 200) return res;
      }
    }
    return call(`/api/uploads/${uploadId}/complete`, { method: 'POST', headers });
  };

  const close = () => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { base, dir, call, cookieOf, login, upload, close };
}
