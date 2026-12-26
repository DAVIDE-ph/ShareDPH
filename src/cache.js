// Cache degli elenchi di file delle condivisioni: in memoria oppure su Redis.
import { createClient } from 'redis';
import { setting } from './settings.js';

const memory = new Map();
let client = null;
let clientUrl = '';

async function redis() {
  const url = setting('cache.redis-enabled') ? setting('cache.redis-url') : '';
  if (url !== clientUrl) {
    client?.destroy();
    client = null;
    clientUrl = url;
    if (url) {
      client = createClient({ url, disableOfflineQueue: true });
      client.on('error', (e) => console.error('Redis:', e.message));
      client.connect().catch(() => {});
    }
  }
  return client?.isReady ? client : null;
}

export async function cached(key, load) {
  const ttl = setting('cache.ttl');
  const r = await redis();
  if (r) {
    try {
      const hit = await r.get(`share:${key}`);
      if (hit) return JSON.parse(hit);
      const value = load();
      await r.set(`share:${key}`, JSON.stringify(value), { expiration: { type: 'EX', value: ttl } });
      return value;
    } catch { return load(); }
  }
  const hit = memory.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = load();
  memory.delete(key);
  memory.set(key, { value, until: Date.now() + ttl * 1000 });
  while (memory.size > setting('cache.maxItems')) memory.delete(memory.keys().next().value);
  return value;
}

export async function forget(key) {
  memory.delete(key);
  (await redis())?.del(`share:${key}`).catch(() => {});
}
