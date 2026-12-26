// Errori bilingui e piccole utilità condivise dalle rotte.
export class HttpError extends Error {
  constructor(status, it, en = it) {
    super(it);
    this.status = status;
    this.en = en;
  }
}
export const fail = (status, it, en) => { throw new HttpError(status, it, en); };

export const text = (v, max) => String(v ?? '').trim().slice(0, max);

export function positiveInt(v, it, en, max = 1e9) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) fail(400, `${it} non valido`, `Invalid ${en}`);
  return n;
}

export const isEmail = (v) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(v) && v.length <= 200;
