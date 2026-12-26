// Impostazioni: il mio account, utenti e configurazione del sito.
import { h, L, lang, api, view, state, size, guard, navigate, field, select, formData, card, toast, saved } from './core.js';

const CATEGORIES = () => [['general', L('Generale', 'General')], ['email', 'Email'], ['share', L('Condivisioni', 'Shares')],
  ['smtp', 'SMTP'], ['oauth', L('Login tramite social', 'Social login')], ['ldap', 'LDAP'], ['s3', 'S3'],
  ['legal', L('Legale', 'Legal')], ['cache', 'Cache']];

function layout(active, ...content) {
  const link = (href, text) => h('a', { href, 'data-nav': '', 'aria-current': active === href ? 'page' : null }, text);
  view.append(h('div', { className: 'settings' },
    h('aside', {},
      link('/settings/account', L('Il mio account', 'My account')),
      state.me.user.isAdmin && [
        link('/settings/users', L('Utenti', 'Users')),
        h('h3', {}, L('Configurazione', 'Configuration')),
        CATEGORIES().map(([id, text]) => link(`/settings/config/${id}`, text)),
      ]),
    h('section', {}, content)));
}

const actions = (text = L('Salva', 'Save')) => h('div', { className: 'actions' }, h('button', {}, text));
const boxForm = (title, onSubmit, ...children) => h('form', { className: 'card', onsubmit: guard(onSubmit) }, h('h2', {}, title), children);

// ---------- account ----------
function totpCard(account) {
  const box = h('div');
  const passwordField = () => account.hasPassword || account.isLdap
    ? field('Password', { name: 'password', type: 'password', required: true, autocomplete: 'current-password', desc: L('Inserisci la password attuale', 'Enter your current password') })
    : null;
  const code = () => field(L('Codice a 6 cifre', '6-digit code'), { name: 'code', inputMode: 'numeric', autocomplete: 'one-time-code', required: true });
  const form = (onSubmit, ...children) => h('form', { onsubmit: guard(onSubmit) }, children);

  if (account.totpEnabled) {
    box.append(form(async (e) => {
      await api('/account/totp/disable', { method: 'POST', body: formData(e.target) });
      state.render();
    }, h('p', {}, L('La verifica in due passaggi è attiva.', 'Two-factor authentication is on.')), passwordField(), code(),
      actions(L('Disattiva', 'Disable'))));
  } else {
    box.append(form(async (e) => {
      const { qr, secret } = await api('/account/totp/start', { method: 'POST', body: formData(e.target) });
      box.replaceChildren(form(async (ev) => {
        await api('/account/totp/enable', { method: 'POST', body: formData(ev.target) });
        toast(L('Verifica in due passaggi attivata', 'Two-factor authentication enabled'));
        state.render();
      }, h('p', {}, L('Inquadra il codice con la tua app di autenticazione, poi scrivi il codice mostrato.', 'Scan with your authenticator app, then enter the code it shows.')),
        h('img', { src: qr, alt: 'QR code', width: 220, height: 220 }),
        h('p', { className: 'muted' }, L('Oppure inserisci a mano: ', 'Or enter manually: '), h('code', {}, secret)),
        code(), actions(L('Attiva', 'Enable'))));
    }, passwordField(), actions(L('Iniziare', 'Start'))));
  }
  return card(h('h2', {}, L('Sicurezza', 'Security')), h('div', { className: 'tab' }, '2FA · TOTP'), box);
}

function themeCard() {
  const current = localStorage.getItem('theme') || 'system';
  const buttons = [['dark', `☾ ${L('Scuro', 'Dark')}`], ['light', `☀ ${L('Chiaro', 'Light')}`], ['system', `▭ ${L('Sistema', 'System')}`]]
    .map(([id, text]) => h('button', {
      type: 'button', 'aria-pressed': String(id === current),
      onclick: (e) => {
        localStorage.setItem('theme', id);
        document.documentElement.dataset.theme = id;
        buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
      },
    }, text));
  return card(h('h2', {}, L('Schema di colori', 'Color scheme')), h('div', { className: 'segmented' }, buttons));
}

export async function accountPage() {
  const account = await api('/account');
  const { me } = state;
  const language = select('', 'lang', [['it', 'Italiano'], ['en', 'English']], lang);
  language.querySelector('select').setAttribute('aria-label', L('Lingua', 'Language'));
  language.addEventListener('change', (e) => { localStorage.setItem('lang', e.target.value); location.reload(); });
  const identity = (p) => account.identities.find((i) => i.provider === p.id);

  layout('/settings/account',
    h('h1', {}, L('Il mio account', 'My account')),
    boxForm(L('Informazioni sull’account', 'Account information'), async (e) => {
      await api('/account', { method: 'PUT', body: formData(e.target) });
      saved();
      state.render();
    }, field(L('Nome utente', 'Username'), { name: 'username', value: account.username, required: true, readOnly: account.isLdap }),
      field('Email', { name: 'email', type: 'email', value: account.email }), actions()),
    !account.isLdap && boxForm('Password', async (e) => {
      await api('/account/password', { method: 'POST', body: formData(e.target) });
      toast(L('Password cambiata', 'Password changed'));
      state.render();
    }, account.hasPassword && field(L('Vecchia password', 'Old password'), { name: 'current', type: 'password', required: true, autocomplete: 'current-password' }),
      field(L('Nuova password', 'New password'), { name: 'next', type: 'password', required: true, minLength: 8, autocomplete: 'new-password' }),
      actions()),
    totpCard(account),
    me.providers.length > 0 && card(h('h2', {}, L('Account collegati', 'Linked accounts')),
      h('ul', { className: 'list' }, me.providers.map((p) => h('li', {},
        h('span', { className: 'name' }, p.name, identity(p) && h('span', { className: 'muted' }, ` · ${identity(p).label}`)),
        identity(p)
          ? h('button', {
            className: 'danger small',
            onclick: guard(async () => { await api(`/account/identities/${p.id}`, { method: 'DELETE' }); state.render(); }),
          }, L('Scollega', 'Unlink'))
          : h('a', { className: 'button ghost small', href: `/api/oauth/${p.id}/start?link=1` }, L('Collega', 'Link')))))),
    card(h('h2', {}, L('Lingua', 'Language')), language),
    themeCard(),
    h('div', { className: 'center' }, h('button', {
      className: 'danger',
      onclick: guard(async () => {
        if (!confirm(L('Eliminare il tuo account e tutte le tue condivisioni? Non si può annullare.', 'Delete your account and all your shares? This cannot be undone.'))) return;
        const password = account.hasPassword || account.isLdap ? prompt(L('Scrivi la password per confermare', 'Type your password to confirm')) : '';
        if (password === null) return;
        await api('/account', { method: 'DELETE', body: { password } });
        navigate('/');
      }),
    }, L('Elimina account', 'Delete account'))));
}

// ---------- utenti ----------
export async function usersPage() {
  const users = await api('/users');
  const patch = (id, body) => guard(async () => { await api(`/users/${id}`, { method: 'PATCH', body }); saved(); state.render(); });
  layout('/settings/users',
    h('h1', {}, L('Utenti', 'Users')),
    card(h('ul', { className: 'list' }, users.map((u) => h('li', { className: 'row' },
      h('div', { className: 'name' }, u.username,
        h('div', { className: 'muted' }, [u.email, u.is_admin && L('amministratore', 'administrator'), u.is_ldap && 'LDAP', u.totp_enabled && '2FA'].filter(Boolean).join(' · '))),
      u.username !== state.me.user.username && [
        h('button', { className: 'ghost small', onclick: patch(u.id, { isAdmin: !u.is_admin }) }, u.is_admin ? L('Togli admin', 'Remove admin') : L('Rendi admin', 'Make admin')),
        !u.is_ldap && h('button', {
          className: 'ghost small',
          onclick: guard(async () => {
            const password = prompt(L(`Nuova password per ${u.username} (min. 8 caratteri)`, `New password for ${u.username} (min. 8 characters)`));
            if (password) await patch(u.id, { password })();
          }),
        }, L('Nuova password', 'Reset password')),
        u.totp_enabled && h('button', { className: 'ghost small', onclick: patch(u.id, { disableTotp: true }) }, L('Disattiva 2FA', 'Disable 2FA')),
        h('button', {
          className: 'danger small',
          onclick: guard(async () => {
            if (!confirm(L(`Eliminare l'utente "${u.username}" e tutte le sue condivisioni?`, `Delete user "${u.username}" and all their shares?`))) return;
            await api(`/users/${u.id}`, { method: 'DELETE' });
            state.render();
          }),
        }, L('Elimina', 'Delete')),
      ])))),
    boxForm(L('Nuovo utente', 'New user'), async (e) => {
      const data = new FormData(e.target);
      const res = await api('/users', { method: 'POST', body: { ...Object.fromEntries(data), isAdmin: data.has('isAdmin') } });
      if (res.invited) toast(L('Invito inviato', 'Invite sent'));
      state.render();
    }, h('div', { className: 'grid' },
      field(L('Nome utente', 'Username'), { name: 'username', required: true, autocomplete: 'off' }),
      field('Email', { name: 'email', type: 'email', autocomplete: 'off' }),
      field('Password', {
        name: 'password', type: 'password', minLength: 8, autocomplete: 'new-password', required: !state.me.mail,
        placeholder: state.me.mail ? L('Vuota = invito per email', 'Empty = email invite') : '',
      })),
      h('label', {}, h('input', { type: 'checkbox', name: 'isAdmin' }), L('Amministratore', 'Administrator')),
      actions(L('Crea utente', 'Create user'))));
}

// ---------- configurazione ----------
const UNITS = () => [['minutes', L('minuti', 'minutes')], ['hours', L('ore', 'hours')], ['days', L('giorni', 'days')],
  ['weeks', L('settimane', 'weeks')], ['months', L('mesi', 'months')], ['years', L('anni', 'years')]];
const BYTES = [[1024, 'KB'], [1024 ** 2, 'MB'], [1024 ** 3, 'GB']];

// Restituisce il controllo e una funzione che legge il valore.
function control(def, label) {
  const aria = { 'aria-label': label };
  if (def.type === 'boolean') {
    const el = h('input', { type: 'checkbox', role: 'switch', className: 'switch', checked: def.value, ...aria });
    return [el, () => el.checked];
  }
  if (def.type === 'text') {
    const el = h('textarea', { rows: 6, value: def.value, ...aria });
    return [el, () => el.value];
  }
  if (def.type === 'timespan' || def.type === 'filesize') {
    const time = def.type === 'timespan';
    const options = time ? UNITS() : BYTES;
    let amount;
    let unit;
    if (time) [amount, unit] = def.value.split(' ');
    else {
      unit = [...BYTES].reverse().find(([n]) => def.value >= n)?.[0] || 1024;
      amount = +(def.value / unit).toFixed(2);
    }
    const number = h('input', { type: 'number', min: 0, step: time ? 1 : 'any', value: amount, ...aria });
    const sel = h('select', { 'aria-label': `${label} (${L('unità', 'unit')})` }, options.map(([v, t]) => h('option', { value: v }, t)));
    sel.value = unit;
    return [h('div', { className: 'row nowrap-row' }, number, sel),
      () => (time ? `${number.value || 0} ${sel.value}` : Math.round(Number(number.value) * Number(sel.value)))];
  }
  const el = h('input', {
    type: def.type === 'number' ? 'number' : def.obscured ? 'password' : 'text', value: def.value, ...aria,
    autocomplete: def.obscured ? 'new-password' : 'off',
    placeholder: def.obscured && def.hasValue ? L('•••••• salvata', '•••••• saved') : '',
  });
  return [el, () => (def.type === 'number' ? Number(el.value) : el.value)];
}

function logoRow(hasLogo) {
  const upload = guard(async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const res = await fetch('/api/admin/logo', { method: 'PUT', headers: { 'X-Requested-With': 'share', 'X-Lang': lang, 'Content-Type': 'image/png' }, body: file });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `${res.status}`);
    location.reload();
  });
  return h('div', { className: 'setting' },
    h('div', {}, h('strong', {}, 'Logo'), h('div', { className: 'muted' }, L('PNG quadrato, massimo 1 MB', 'Square PNG, up to 1 MB'))),
    h('div', {}, h('input', { type: 'file', accept: 'image/png', 'aria-label': 'Logo', onchange: upload }),
      hasLogo && h('button', { type: 'button', className: 'danger small', onclick: guard(async () => { await api('/admin/logo', { method: 'DELETE' }); location.reload(); }) }, L('Rimuovi logo', 'Remove logo'))));
}

export async function configPage(category) {
  const data = await api(`/admin/config/${category}`);
  const i = lang === 'en' ? 1 : 0;
  const controls = data.fields.map((def) => {
    const [element, read] = control(def, def.label[i]);
    let touched = false;
    element.addEventListener('input', () => (touched = true));
    element.addEventListener('change', () => (touched = true));
    const clear = def.obscured && def.hasValue && h('label', { className: 'muted' },
      h('input', { type: 'checkbox', onchange: (e) => { touched = e.target.checked; element.value = ''; element.disabled = e.target.checked; } }),
      L('Rimuovi il valore salvato', 'Remove the saved value'));
    const row = h('div', { className: `setting${def.type === 'text' ? ' wide-setting' : ''}` },
      h('div', {}, h('strong', {}, def.label[i]), h('div', { className: 'muted pre' }, def.desc[i])),
      h('div', {}, element, clear));
    return { name: def.name, row, read, changed: () => touched };
  });

  layout(`/settings/config/${category}`,
    h('h1', {}, data.title[i]),
    h('form', {
      className: 'card',
      onsubmit: guard(async () => {
        const body = Object.fromEntries(controls.filter((c) => c.changed()).map((c) => [c.name, c.read()]));
        if (!Object.keys(body).length) return toast(L('Nessuna modifica da salvare', 'Nothing to save'));
        await api(`/admin/config/${category}`, { method: 'PUT', body });
        saved();
        state.render();
      }),
    }, controls.map((c) => c.row), category === 'general' && logoRow(data.hasLogo), actions()),
    data.redirectUris && card(h('h2', {}, L('URL di reindirizzamento', 'Redirect URLs')),
      h('p', { className: 'muted' }, L('Da registrare presso il provider.', 'Register these with your provider.')),
      data.redirectUris.map((r) => h('p', {}, h('strong', {}, `${r.name}: `), h('code', {}, r.url)))),
    category === 'smtp' && boxForm(L('Email di prova', 'Test email'), async (e) => {
      await api('/admin/smtp/test', { method: 'POST', body: formData(e.target) });
      toast(L('Email inviata', 'Email sent'));
    }, field(L('Destinatario', 'Recipient'), { name: 'to', type: 'email', required: true }),
      h('p', { className: 'muted' }, L('Usa le impostazioni salvate.', 'Uses the saved settings.')),
      actions(L('Invia e-mail di prova', 'Send test email'))));
}
