// TOTP (RFC 6238): SHA-1, 6 cifre, 30 secondi, come le app Authenticator.
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const newSecret = () => Array.from(crypto.randomBytes(32), (b) => ALPHABET[b % 32]).join('');

function decode(secret) {
  let bits = '';
  for (const c of secret) bits += ALPHABET.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
}

export function codeAt(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', decode(secret)).update(counter).digest();
  const offset = mac[19] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1e6).padStart(6, '0');
}

const used = new Map(); // utente -> ultimo intervallo accettato (un codice vale una volta)

export function verifyTotp(userId, secret, code) {
  const now = Math.floor(Date.now() / 30000);
  const given = String(code || '').replace(/\s/g, '');
  for (const step of [now, now - 1, now + 1]) {
    if (codeAt(secret, step) === given && step > (used.get(userId) ?? 0)) {
      used.set(userId, step);
      return true;
    }
  }
  return false;
}

export const otpauthUrl = (app, user, secret) =>
  `otpauth://totp/${encodeURIComponent(app)}:${encodeURIComponent(user)}?secret=${secret}&issuer=${encodeURIComponent(app)}`;
