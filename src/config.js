// Impostazioni di avvio (variabili d'ambiente). Tutto il resto si modifica dal sito.
import path from 'node:path';

const num = (name, def) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} non valido: ${raw}`);
  return n;
};

// "1" = un reverse proxy davanti, "false" = nessuno (default)
function trustProxy(raw) {
  if (!raw || raw === 'false') return false;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

export const config = {
  port: num('PORT', 3000),
  dataDir: path.resolve(process.env.DATA_DIR || './data'),
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  maxFiles: num('MAX_FILES', 100),
  logRetentionDays: num('LOG_RETENTION_DAYS', 0),
  trustProxy: trustProxy(process.env.TRUST_PROXY),
  // valgono finché non vengono salvati dal sito
  defaults: {
    'general.appName': process.env.APP_NAME,
    'general.appUrl': process.env.APP_URL,
    'share.maxSize': process.env.MAX_SHARE_SIZE_MB ? num('MAX_SHARE_SIZE_MB', 2048) * 1024 * 1024 : undefined,
  },
  // uscita di emergenza se ci si chiude fuori con "disabilita password"
  allowPasswordLogin: process.env.ALLOW_PASSWORD_LOGIN === 'true',
};
