// Funzioni comuni. Il DOM si costruisce con h(): i dati finiscono solo in nodi di testo.
export const view = document.getElementById('view');
export const state = { me: null, render: () => {} };

export const lang = localStorage.getItem('lang') === 'en' ? 'en' : 'it';
export const L = (it, en) => (lang === 'en' ? en : it);
document.documentElement.lang = lang;
document.cookie = `lang=${lang}; path=/; max-age=31536000; samesite=lax`;

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return el;
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'X-Requested-With': 'share', 'X-Lang': lang, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `${L('Errore', 'Error')} ${res.status}`), { status: res.status });
  return data;
}

export function navigate(url) {
  history.pushState(null, '', url);
  state.render();
}

let toastTimer;
export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}
export const saved = () => toast(L('Salvato', 'Saved'));

// Esegue un'azione e mostra l'eventuale errore.
export const guard = (fn) => async (event) => {
  event?.preventDefault();
  try { await fn(event); } catch (e) { toast(e.message); }
};

export const size = (n) => {
  if (n === null || n === undefined) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i && n < 10 ? 1 : 0)} ${units[i]}`;
};
export const date = (ts) => new Date(ts).toLocaleString(L('it-IT', 'en-GB'), { dateStyle: 'short', timeStyle: 'medium' });
export const expiry = (ts) => (ts ? `${L('scade il', 'expires')} ${date(ts)}` : L('nessuna scadenza', 'never expires'));

export async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast(L('Link copiato', 'Link copied'));
  } catch {
    prompt(L('Copia il link:', 'Copy the link:'), value); // senza HTTPS gli appunti non sono disponibili
  }
}

export const linkBox = (url) => h('div', { className: 'row nowrap-row' },
  h('input', { value: url, readOnly: true, 'aria-label': 'Link', onfocus: (e) => e.target.select() }),
  h('button', { type: 'button', onclick: () => copy(url) }, L('Copia link', 'Copy link')));

export function field(label, { desc, ...props }) {
  const input = h(props.rows ? 'textarea' : 'input', props);
  const eye = props.type === 'password' && h('button', {
    type: 'button', className: 'eye', 'aria-label': L('Mostra password', 'Show password'),
    onclick: () => { input.type = input.type === 'password' ? 'text' : 'password'; },
  }, '👁');
  return h('label', {}, label, desc && h('div', { className: 'muted' }, desc),
    eye ? h('div', { className: 'with-eye' }, input, eye) : input);
}

export function select(label, name, options, value) {
  const el = h('select', { name, 'aria-label': label }, options.map(([v, t]) => h('option', { value: v }, t)));
  if (value !== undefined) el.value = value;
  return h('label', {}, label, el);
}

export function expirySelect() {
  const max = state.me.maxExpirationHours;
  const all = [[1, L('1 ora', '1 hour')], [24, L('1 giorno', '1 day')], [168, L('7 giorni', '7 days')], [720, L('30 giorni', '30 days')]];
  const options = max ? all.filter(([v]) => v < max) : all;
  if (max) options.push([max, L('Massimo consentito', 'Maximum allowed')]);
  else options.push(['', L('Mai', 'Never')]);
  const preferred = options.some(([v]) => v === 168) ? 168 : options.at(-1)[0];
  return select(L('Scadenza', 'Expiration'), 'expiresHours', options, String(preferred));
}

export const formData = (form) => Object.fromEntries(new FormData(form));
export const card = (...children) => h('div', { className: 'card' }, ...children);
export const errorLine = () => h('p', { className: 'error', role: 'alert' });
export const unavailable = (message) => card(h('h1', {}, L('Non disponibile', 'Not available')), h('p', {}, message));

// Markdown essenziale (titoli, elenchi, grassetto, corsivo, link) senza innerHTML.
export function markdown(source) {
  const inline = (line) => line.split(/(\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/).map((part) => {
    let m;
    if ((m = part.match(/^\*\*(.+)\*\*$/))) return h('strong', {}, m[1]);
    if ((m = part.match(/^\*(.+)\*$/))) return h('em', {}, m[1]);
    if ((m = part.match(/^\[(.+)\]\((https?:.+)\)$/))) return h('a', { href: m[2], rel: 'noreferrer', target: '_blank' }, m[1]);
    return part;
  });
  return source.split(/\n\s*\n/).map((block) => {
    const heading = block.match(/^(#{1,3})\s+(.*)$/);
    if (heading) return h(`h${heading[1].length}`, {}, inline(heading[2]));
    const lines = block.split('\n');
    if (lines.every((l) => /^[-*]\s+/.test(l))) return h('ul', {}, lines.map((l) => h('li', {}, inline(l.replace(/^[-*]\s+/, '')))));
    return h('p', {}, lines.flatMap((l, i) => (i ? [h('br'), ...inline(l)] : inline(l))));
  });
}
