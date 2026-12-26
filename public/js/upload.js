// Scelta dei file e upload a blocchi.
import { h, L, api, view, state, size, field, formData, errorLine, linkBox, card, unavailable } from './core.js';

function sendChunk(url, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest(); // fetch non dà l'avanzamento
    xhr.open('PUT', url);
    xhr.setRequestHeader('X-Requested-With', 'share');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => resolve({ status: xhr.status, body: xhr.response || {} });
    xhr.onerror = () => reject(new Error(L('Connessione interrotta', 'Connection lost')));
    xhr.send(blob);
  });
}

async function uploadFiles(files, options, onProgress) {
  const { uploadId, chunkSize } = await api('/uploads', {
    method: 'POST', body: { ...options, files: files.map((f) => ({ name: f.name, size: f.size })) },
  });
  const total = files.reduce((s, f) => s + f.size, 0) || 1;
  let before = 0;
  for (const [index, file] of files.entries()) {
    let offset = 0;
    let errors = 0;
    while (offset < file.size) {
      try {
        const res = await sendChunk(`/api/uploads/${uploadId}/${index}?offset=${offset}`,
          file.slice(offset, offset + chunkSize), (n) => onProgress((before + offset + n) / total));
        if (res.status === 409 && typeof res.body.received === 'number') offset = res.body.received;
        else if (res.status >= 300) throw new Error(res.body.error || `${L('Errore', 'Error')} ${res.status}`);
        else offset = res.body.received;
        errors = res.status === 409 ? errors + 1 : 0;
        if (errors > 5) throw new Error(L('Upload non riuscito', 'Upload failed'));
      } catch (e) {
        if (++errors > 3) throw e;
        await new Promise((r) => setTimeout(r, errors * 1000));
      }
    }
    before += file.size;
  }
  return api(`/uploads/${uploadId}/complete`, { method: 'POST' });
}

function filePicker(onAdd) {
  let files = [];
  const list = h('ul', { className: 'list' });
  const draw = () => list.replaceChildren(...files.map((f) => h('li', {},
    h('span', { className: 'name' }, f.name),
    h('span', { className: 'muted' }, size(f.size)),
    h('button', { type: 'button', className: 'ghost small', onclick: () => { files = files.filter((x) => x !== f); draw(); } }, L('Togli', 'Remove')))));
  const add = (incoming) => {
    if (!incoming.length) return;
    files = [...files, ...incoming];
    draw();
    onAdd();
  };
  const input = h('input', { type: 'file', multiple: true, onchange: () => { add([...input.files]); input.value = ''; } });
  const zone = h('label', {
    className: 'drop',
    ondragover: (e) => { e.preventDefault(); zone.classList.add('over'); },
    ondragleave: () => zone.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); zone.classList.remove('over'); add([...e.dataTransfer.files]); },
  }, input, h('strong', {}, L('Trascina qui i file o fai clic per sceglierli', 'Drop files here or click to choose')),
    h('div', { className: 'muted' }, `${L('Massimo', 'Up to')} ${size(state.me.maxSize)}`));
  return { element: h('div', {}, zone, list), files: () => files };
}

// Modulo con barra di avanzamento. "options" sono i campi inviati insieme ai file.
function uploadForm(options, buttonText, extra, onDone) {
  const bar = h('progress', { max: 1, value: 0, hidden: true });
  const error = errorLine();
  const button = h('button', {}, buttonText);
  const check = () => {
    const files = picker.files();
    if (!files.length) return (error.textContent = L('Scegli almeno un file', 'Choose at least one file'), false);
    if (files.reduce((s, f) => s + f.size, 0) > state.me.maxSize) return (error.textContent = L('File troppo grandi', 'Files too large'), false);
    error.textContent = '';
    return true;
  };
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (!check()) return;
      const body = { ...extra, ...formData(e.target) };
      // il modulo chiede i giorni, il server ragiona in ore
      if ('expiresDays' in body) {
        const max = state.me.maxExpirationHours;
        const hours = Math.ceil(Number(body.expiresDays) * 24);
        body.expiresHours = hours ? (max ? Math.min(hours, max) : hours) : '';
        delete body.expiresDays;
      }
      if (body.recipients) body.recipients = body.recipients.split(/[,;\s]+/).filter(Boolean);
      button.disabled = true;
      bar.hidden = false;
      try {
        onDone(await uploadFiles(picker.files(), body, (p) => (bar.value = p)));
      } catch (err) {
        error.textContent = err.message;
        button.disabled = false;
        bar.hidden = true;
      }
    },
  }, options, bar, error, button);
  const picker = filePicker(() => (error.textContent = ''));
  return { picker, form, check };
}

export function newSharePage() {
  const { me } = state;
  const maxDays = me.maxExpirationHours / 24;
  const options = [
    h('div', { className: 'grid' },
      field(L('Titolo', 'Title'), { name: 'name', maxLength: 100, placeholder: L('Facoltativo', 'Optional') }),
      me.user && field(L('Link personalizzato', 'Custom link'), { name: 'link', pattern: '[A-Za-z0-9_\\-]{3,50}', placeholder: L('Generato se vuoto', 'Generated if empty') }),
      field(L('Disponibile per (giorni)', 'Available for (days)'), {
        name: 'expiresDays', type: 'number', min: maxDays && maxDays < 1 ? 'any' : 1, step: 'any', required: !!maxDays,
        max: maxDays || null, value: maxDays ? +Math.min(7, maxDays).toFixed(2) : 7,
        placeholder: L('Senza scadenza', 'Never expires'),
      }),
      field(L('Limite di download', 'Download limit'), { name: 'maxDownloads', type: 'number', min: 1, placeholder: L('Illimitati', 'Unlimited') }),
      field('Password', { name: 'password', type: 'password', autocomplete: 'new-password', placeholder: L('Facoltativa', 'Optional') })),
    me.user && me.emailRecipients && field(L('Invia il link per email a', 'Email the link to'), { name: 'recipients', placeholder: 'mario@esempio.it, anna@esempio.it' }),
    field(L('Messaggio', 'Message'), { name: 'description', rows: 3, maxLength: 2000 }),
    h('label', {}, h('input', { type: 'checkbox', name: 'requireSignature' }),
      L('Richiedi nome, cognome e firma prima del download', 'Require name and signature before download')),
  ];
  let dialog;
  const { picker, form, check } = uploadForm(options, L('Carica e crea link', 'Upload and create link'), {}, (res) => {
    dialog?.close();
    view.replaceChildren(card(
      h('h1', {}, L('Condivisione pronta', 'Share ready')),
      linkBox(`${location.origin}/s/${res.id}`),
      res.mailFailed && h('p', { className: 'error' }, L('Invio email non riuscito: manda il link a mano.', 'Email delivery failed: send the link yourself.')),
      h('p', {}, h('a', { href: '/', 'data-nav': '' }, L('Crea un’altra condivisione', 'Create another share')),
        me.user && [' · ', h('a', { href: `/logs?share=${encodeURIComponent(res.id)}`, 'data-nav': '' }, L('Vedi il registro', 'View log'))])));
  });
  const title = h('h1', {}, L('Nuova condivisione', 'New share'));
  // di norma le opzioni sono in pagina; con "Apri subito le opzioni" stanno in una finestra
  if (!me.autoOpenShareModal) return view.append(title, card(picker.element, form));

  dialog = h('dialog', {},
    h('div', { className: 'dialog-head' }, h('h2', {}, L('Condividi', 'Share')),
      h('button', { type: 'button', className: 'ghost small', onclick: () => dialog.close() }, '✕')),
    form);
  const note = errorLine();
  const open = () => {
    note.textContent = picker.files().length ? '' : L('Scegli almeno un file', 'Choose at least one file');
    if (picker.files().length && !dialog.open && check()) dialog.showModal();
  };
  picker.element.querySelector('input').addEventListener('change', () => setTimeout(open));
  picker.element.addEventListener('drop', () => setTimeout(open));
  view.append(title, card(picker.element, note, h('button', { type: 'button', onclick: open }, L('Condividi', 'Share'))), dialog);
}

export async function guestUploadPage(id) {
  let request;
  try { request = await api(`/requests/${id}`); } catch (e) { return view.append(unavailable(e.message)); }
  if (request.loginRequired) {
    return view.append(card(h('h1', {}, request.name),
      h('p', {}, L('Per inviare file devi accedere.', 'Sign in to send files.')),
      h('a', { className: 'button', href: '/login', 'data-nav': '' }, L('Accedi', 'Sign in'))));
  }
  const { picker, form } = uploadForm([
    field(L('Il tuo nome', 'Your name'), { name: 'sender', maxLength: 60, placeholder: L('Facoltativo', 'Optional') }),
    field(L('Messaggio', 'Message'), { name: 'message', rows: 3, maxLength: 2000 }),
    h('p', { className: 'muted' }, L('L’invio viene registrato con indirizzo IP, browser e orario.', 'Uploads are logged with IP address, browser and time.')),
  ], L('Invia file', 'Send files'), { requestId: decodeURIComponent(id) }, () => view.replaceChildren(
    card(h('h1', {}, L('File inviati', 'Files sent')), h('p', {}, L('Grazie!', 'Thank you!')))));
  view.append(h('h1', {}, request.name), card(picker.element, form));
}
