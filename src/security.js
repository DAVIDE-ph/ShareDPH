import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { get, run } from './db.js';

const scrypt = promisify(crypto.scrypt);

export const randomId = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':');
  if (!salt || !key) return false; // account senza password
  const actual = await scrypt(String(password), Buffer.from(salt, 'hex'), 64);
  return crypto.timingSafeEqual(actual, Buffer.from(key, 'hex'));
}

run("INSERT OR IGNORE INTO settings (key, value) VALUES ('secret', ?)", randomId(32));
const secret = get("SELECT value FROM settings WHERE key = 'secret'").value;

export const sign = (value) => crypto.createHmac('sha256', secret).update(value).digest('base64url');

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// Limite ai tentativi di password falliti (in memoria).
const failures = new Map();
const WINDOW = 15 * 60 * 1000;
const MAX = 10;

export function isBlocked(key) {
  const f = failures.get(key);
  if (f && Date.now() > f.until) failures.delete(key);
  return (failures.get(key)?.count || 0) >= MAX;
}

export function addFailure(key) {
  const f = failures.get(key) || { count: 0, until: Date.now() + WINDOW };
  f.count++;
  failures.set(key, f);
}

export const clearFailures = (key) => failures.delete(key);

setInterval(() => {
  for (const [k, f] of failures) if (Date.now() > f.until) failures.delete(k);
}, WINDOW).unref();
