import { run } from './db.js';

export function parseUserAgent(ua = '') {
  const version = (re) => ua.match(re)?.[1]?.split('.')[0] || '';
  const browsers = [
    ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/],
    ['Opera', /(?:OPR|Opera)\/([\d.]+)/],
    ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
    ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
    ['Safari', /Version\/([\d.]+).*Safari/],
    ['curl', /curl\/([\d.]+)/],
    ['Wget', /Wget\/([\d.]+)/],
  ];
  const found = browsers.find(([, re]) => re.test(ua));
  let browser = found ? `${found[0]} ${version(found[1])}`.trim() : 'Sconosciuto';
  const bot = /bot|crawler|spider|preview|facebookexternalhit|WhatsApp/i.test(ua);
  if (bot) browser = `Bot (${ua.split(/[\/ ]/)[0].slice(0, 30)})`;

  const os =
    /Windows NT/.test(ua) ? 'Windows' :
    /Android/.test(ua) ? 'Android' :
    /iPhone|iPad|iPod/.test(ua) ? 'iOS' :
    /CrOS/.test(ua) ? 'ChromeOS' :
    /Mac OS X|Macintosh/.test(ua) ? 'macOS' :
    /Linux/.test(ua) ? 'Linux' : 'Sconosciuto';

  const device =
    bot ? 'Bot' :
    /iPad|Tablet|Android(?!.*Mobile)/.test(ua) ? 'Tablet' :
    /Mobi|iPhone|iPod/.test(ua) ? 'Telefono' : 'Computer';

  return { browser, os, device };
}

export const clientIp = (req) => (req.ip || req.socket.remoteAddress || '').replace(/^::ffff:/, '');

export function logEvent(req, { action, outcome = 'ok', share, file = '', username, ownerId, bytes = null, signature }) {
  const ua = String(req.headers['user-agent'] || '').slice(0, 500);
  const { browser, os, device } = parseUserAgent(ua);
  const result = run(
    `INSERT INTO logs (ts, action, outcome, ip, browser, os, device, user_agent, referer,
       username, owner_id, share_id, share_name, file_name, bytes, signature_id, signer)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    Date.now(), action, outcome, clientIp(req), browser, os, device, ua,
    String(req.headers.referer || '').slice(0, 500),
    username ?? req.user?.username ?? '',
    ownerId ?? (share ? share.owner_id : req.user?.id) ?? null,
    share?.id ?? '', share?.name ?? '', file, bytes,
    signature?.id ?? null, signature ? `${signature.first_name} ${signature.last_name}` : '',
  );
  return result.lastInsertRowid;
}

export const setOutcome = (id, outcome, bytes) =>
  run('UPDATE logs SET outcome = ?, bytes = ? WHERE id = ?', outcome, bytes, id);
