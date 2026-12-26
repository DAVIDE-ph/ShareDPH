// Elenco condivisioni, pagina di download, richieste di file e registro.
import { h, L, api, view, state, size, date, expiry, copy, guard, navigate, field, expirySelect, formData, errorLine, card, unavailable } from './core.js';
import { signatureForm } from './signature.js';

// Finestra con l'elenco completo di chi ha firmato e scaricato.
async function showDownloads(share) {
  const rows = await api(`/shares/${share.id}/downloads`);
  const dialog = h('dialog', { className: 'wide-dialog', onclose: () => dialog.remove() },
    h('div', { className: 'dialog-head' },
      h('h2', {}, `${L('Chi ha scaricato', 'Who downloaded')}: ${share.name}`),
      h('button', { type: 'button', className: 'ghost small', 'aria-label': L('Chiudi', 'Close'), onclick: () => dialog.close() }, '✕')),
    rows.length
      ? h('div', { className: 'table' }, h('table', {},
        h('thead', {}, h('tr', {}, [L('Quando', 'When'), L('Chi', 'Who'), L('Firma', 'Signature'), 'File', L('Esito', 'Outcome'), 'IP', 'Browser', L('Sistema', 'System')]
          .map((t) => h('th', {}, t)))),
        h('tbody', {}, rows.map((r) => h('tr', {},
          h('td', { className: 'nowrap' }, date(r.ts)),
          h('td', {}, r.signer || r.username || L('anonimo', 'anonymous')),
          h('td', {}, r.signature_id && h('a', { href: `/api/signatures/${r.signature_id}`, target: '_blank' },
            h('img', { className: 'sign-thumb', src: `/api/signatures/${r.signature_id}`, alt: `${L('Firma di', 'Signature of')} ${r.signer}` }))),
          h('td', {}, r.action === 'sign' ? L('(ha firmato)', '(signed)') : r.file_name),
          h('td', {}, L(r.outcome, OUTCOMES[r.outcome] || r.outcome)),
          h('td', { className: 'nowrap' }, r.ip),
          h('td', {}, r.browser),
          h('td', {}, `${r.os} · ${r.device}`))))))
      : h('p', { className: 'muted' }, L('Nessuno ha ancora scaricato.', 'Nobody has downloaded yet.')));
  document.body.append(dialog);
  dialog.showModal();
}

export async function sharesPage() {
  const shares = await api('/shares');
  view.append(h('h1', {}, L('Condivisioni', 'Shares')), card(shares.length
    ? h('ul', { className: 'list' }, shares.map((s) => h('li', { className: 'row' },
      h('div', { className: 'name' },
        h('a', { href: `/s/${s.id}`, 'data-nav': '' }, s.name), s.has_password ? ' 🔒' : '', s.require_signature ? ' ✍️' : '',
        h('div', { className: 'muted' },
          `${s.file_count} file · ${size(s.size)} · ${s.downloads}${s.max_downloads ? `/${s.max_downloads}` : ''} download · ${expiry(s.expires_at)}`,
          state.me.user.isAdmin ? ` · ${L('di', 'by')} ${s.owner || L('anonimo', 'anonymous')}` : '')),
      h('button', { className: 'small', onclick: guard(() => showDownloads(s)) }, L('Chi ha scaricato', 'Who downloaded')),
      h('button', { className: 'ghost small', onclick: () => copy(`${location.origin}/s/${s.id}`) }, L('Copia link', 'Copy link')),
      h('a', { className: 'button ghost small', href: `/logs?share=${encodeURIComponent(s.id)}`, 'data-nav': '' }, L('Registro', 'Log')),
      h('button', {
        className: 'danger small',
        onclick: guard(async () => {
          if (!confirm(L(`Eliminare "${s.name}" e i suoi file? Il registro resta.`, `Delete "${s.name}" and its files? The log is kept.`))) return;
          await api(`/shares/${s.id}`, { method: 'DELETE' });
          state.render();
        }),
      }, L('Elimina', 'Delete')))))
    : h('p', { className: 'muted' }, L('Non hai ancora condiviso nulla.', 'Nothing shared yet.'))));
}

export async function sharePage(id) {
  let share;
  try { share = await api(`/shares/${id}`); } catch (e) { return view.append(unavailable(e.message)); }
  if (share.locked) {
    const error = errorLine();
    return view.append(h('form', {
      className: 'card narrow',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api(`/shares/${id}/unlock`, { method: 'POST', body: formData(e.target) });
          state.render();
        } catch (err) { error.textContent = err.message; }
      },
    }, h('h1', {}, L('File protetti', 'Protected files')),
      field('Password', { name: 'password', type: 'password', required: true }),
      error, h('button', {}, L('Sblocca', 'Unlock'))));
  }
  const blocked = share.limitReached;
  const canDownload = !blocked && !share.signRequired;
  view.append(card(
    h('h1', {}, share.name),
    share.description && h('p', {}, share.description),
    h('p', { className: 'muted' }, expiry(share.expiresAt)),
    blocked && h('p', { className: 'error' }, L('Limite di download raggiunto.', 'Download limit reached.')),
    h('ul', { className: 'list' }, share.files.map((f) => h('li', {},
      h('span', { className: 'name' }, f.name),
      h('span', { className: 'muted' }, size(f.size)),
      canDownload && h('a', { className: 'button small', href: `/api/shares/${share.id}/files/${f.id}`, download: f.name }, L('Scarica', 'Download'))))),
    !blocked && share.signRequired && signatureForm(id),
    canDownload && share.files.length > 1 && h('a', { className: 'button', href: `/api/shares/${share.id}/zip`, download: '' }, L('Scarica tutto (zip)', 'Download all (zip)')),
    h('p', { className: 'muted' }, L('Accessi e download di questa pagina vengono registrati con indirizzo IP, browser e orario.',
      'Visits and downloads on this page are logged with IP address, browser and time.'))));
}

export async function requestsPage() {
  const requests = await api('/requests');
  view.append(
    h('h1', {}, L('Richiedi file', 'Request files')),
    h('form', {
      className: 'card',
      onsubmit: guard(async (e) => {
        await api('/requests', { method: 'POST', body: formData(e.target) });
        state.render();
      }),
    }, h('p', { className: 'muted' }, L('Crea un link con cui altri possono inviarti file.', 'Create a link others can use to send you files.')),
      h('div', { className: 'grid' },
        field(L('Titolo', 'Title'), { name: 'name', maxLength: 100, required: true }),
        expirySelect(),
        field(L('Quante volte si può usare', 'Number of uses'), { name: 'maxUses', type: 'number', min: 1, max: 1000, value: 1 })),
      state.me.mail && h('label', {}, h('input', { type: 'checkbox', name: 'notify' }), L('Avvisami via email', 'Notify me by email')),
      h('button', {}, L('Crea link', 'Create link'))),
    requests.length > 0 && card(h('ul', { className: 'list' }, requests.map((r) => h('li', { className: 'row' },
      h('div', { className: 'name' }, r.name,
        h('div', { className: 'muted' }, `${L('usato', 'used')} ${r.uses}/${r.max_uses} · ${expiry(r.expires_at)}`)),
      h('button', { className: 'ghost small', onclick: () => copy(`${location.origin}/upload/${r.id}`) }, L('Copia link', 'Copy link')),
      h('button', {
        className: 'danger small',
        onclick: guard(async () => { await api(`/requests/${r.id}`, { method: 'DELETE' }); state.render(); }),
      }, L('Elimina', 'Delete')))))));
}

const ACTIONS = () => ({
  view: L('Apertura pagina', 'Page view'), download: 'Download', download_zip: 'Download zip',
  unlock: L('Sblocco password', 'Password unlock'), upload: 'Upload', delete: L('Eliminazione', 'Deletion'),
  login: L('Accesso', 'Sign-in'), sign: L('Firma', 'Signature'), register: L('Registrazione', 'Registration'),
});
const OUTCOMES = {
  completato: 'completed', interrotto: 'interrupted', 'in corso': 'in progress', fallito: 'failed', errore: 'error',
  'password errata': 'wrong password', 'negato: password': 'denied: password', 'negato: limite raggiunto': 'denied: limit reached', 'negato: firma': 'denied: not signed', ok: 'ok',
};

export async function logsPage() {
  const params = new URLSearchParams(location.search);
  const page = Number(params.get('page')) || 1;
  const data = await api(`/logs?${params}`);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const go = (changes) => {
    const next = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
    navigate(`/logs?${next}`);
  };
  const actions = h('select', { name: 'action', 'aria-label': L('Tipo di evento', 'Event type') },
    h('option', { value: '' }, L('Tutti gli eventi', 'All events')),
    Object.entries(ACTIONS()).map(([value, text]) => h('option', { value }, text)));
  actions.value = params.get('action') || '';
  const head = [L('Quando', 'When'), L('Evento', 'Event'), L('Esito', 'Outcome'), 'IP', 'Browser', L('Sistema', 'System'),
    L('Condivisione', 'Share'), 'File', L('Utente', 'User')];

  view.append(
    h('h1', {}, L('Registro', 'Log')),
    h('form', {
      className: 'filters',
      onsubmit: (e) => { e.preventDefault(); go({ ...formData(e.target), page: '' }); },
    }, h('input', { name: 'q', type: 'search', 'aria-label': L('Cerca', 'Search'), placeholder: L('Cerca IP, file, browser…', 'Search IP, file, browser…'), value: params.get('q') || '' }),
      h('input', { name: 'share', 'aria-label': L('Link condivisione', 'Share link'), placeholder: L('Link condivisione', 'Share link'), value: params.get('share') || '' }),
      actions, h('button', {}, L('Filtra', 'Filter')),
      h('a', { className: 'button ghost', href: `/api/logs.csv?${params}`, download: '' }, L('Esporta CSV', 'Export CSV'))),
    h('div', { className: 'card table' }, h('table', {},
      h('thead', {}, h('tr', {}, head.map((t) => h('th', {}, t)))),
      h('tbody', {}, data.rows.map((r) => h('tr', {},
        h('td', { className: 'nowrap' }, date(r.ts)),
        h('td', {}, ACTIONS()[r.action] || r.action),
        h('td', {}, L(r.outcome, OUTCOMES[r.outcome] || r.outcome)),
        h('td', { className: 'nowrap' }, r.ip),
        h('td', { title: r.user_agent }, r.browser),
        h('td', {}, `${r.os} · ${r.device}`),
        h('td', {}, r.share_name || r.share_id, r.share_id && h('div', { className: 'muted' }, r.share_id)),
        h('td', {}, r.file_name, r.bytes !== null && h('div', { className: 'muted' }, size(r.bytes))),
        h('td', {}, r.signer || r.username || L('anonimo', 'anonymous')))))),
      !data.rows.length && h('p', { className: 'muted' }, L('Nessun evento.', 'No events.'))),
    h('div', { className: 'row' },
      h('button', { className: 'ghost small', disabled: page <= 1, onclick: () => go({ page: page - 1 }) }, L('← Precedenti', '← Newer')),
      h('span', { className: 'muted' }, `${L('Pagina', 'Page')} ${page} / ${pages} · ${data.total} ${L('eventi', 'events')}`),
      h('button', { className: 'ghost small', disabled: page >= pages, onclick: () => go({ page: page + 1 }) }, L('Successivi →', 'Older →'))));
}
