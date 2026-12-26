import { h, L, api, view, state, field, formData, errorLine, navigate, card, toast } from './core.js';

// form con messaggio d'errore sotto i campi
function authForm(title, fields, button, onSubmit, after) {
  const error = errorLine();
  return h('form', {
    className: 'card narrow',
    onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      try { await onSubmit(formData(e.target), e.target); } catch (err) { error.textContent = err.message; }
    },
  }, h('h1', {}, title), fields, error, h('button', { className: 'full' }, button), after);
}

const done = () => navigate('/');
const link = (href, text) => h('a', { href, 'data-nav': '' }, text);

export function loginPage() {
  const { me } = state;
  const params = new URLSearchParams(location.search);
  if (params.get('totp')) {
    return view.append(authForm(L('Verifica in due passaggi', 'Two-factor authentication'),
      field(L('Codice', 'Code'), { name: 'totp', inputMode: 'numeric', autocomplete: 'one-time-code', required: true }),
      L('Conferma', 'Confirm'), async (body) => { await api('/login/totp', { method: 'POST', body }); done(); }));
  }
  const totp = h('div');
  const providers = me.providers.map((p) => h('a', { className: 'button ghost full', href: `/api/oauth/${p.id}/start` },
    `${L('Accedi con', 'Sign in with')} ${p.name}`));
  const extra = h('div', { className: 'stack' },
    providers,
    me.passwordLogin && me.mail && h('p', {}, link('/forgot-password', L('Password dimenticata?', 'Forgot password?'))),
    me.allowRegistration && h('p', {}, link('/register', L('Crea un account', 'Create an account'))));
  const oauthError = params.get('error') && h('p', { className: 'error' }, params.get('error'));

  if (!me.passwordLogin) return view.append(h('div', { className: 'card narrow' }, h('h1', {}, L('Accedi', 'Sign in')), oauthError, extra));
  view.append(authForm(L('Accedi', 'Sign in'), [
    oauthError,
    field(L('Utente o email', 'Username or email'), { name: 'username', required: true, autocomplete: 'username' }),
    field('Password', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }),
    totp,
  ], L('Entra', 'Sign in'), async (body) => {
    const res = await api('/login', { method: 'POST', body });
    if (res.totpRequired) {
      totp.replaceChildren(field(L('Codice a 6 cifre', '6-digit code'), { name: 'totp', inputMode: 'numeric', autocomplete: 'one-time-code', required: true }));
      return totp.querySelector('input').focus();
    }
    done();
  }, extra));
}

export function registerPage() {
  view.append(authForm(L('Crea un account', 'Create an account'), [
    field(L('Nome utente', 'Username'), { name: 'username', required: true, autocomplete: 'username' }),
    field('Email', { name: 'email', type: 'email', required: true, autocomplete: 'email' }),
    field('Password', { name: 'password', type: 'password', required: true, minLength: 8, autocomplete: 'new-password' }),
  ], L('Registrati', 'Register'), async (body) => { await api('/register', { method: 'POST', body }); done(); }));
}

export function forgotPage() {
  view.append(authForm(L('Recupera la password', 'Reset your password'),
    field('Email', { name: 'email', type: 'email', required: true, autocomplete: 'email' }),
    L('Invia link', 'Send link'), async (body) => {
      await api('/forgot-password', { method: 'POST', body });
      view.replaceChildren(card(h('p', {}, L('Se l’indirizzo è registrato riceverai un’email.', 'If the address is registered you will receive an email.'))));
    }));
}

export function resetPage(token) {
  view.append(authForm(L('Nuova password', 'New password'),
    field(L('Nuova password', 'New password'), { name: 'password', type: 'password', required: true, minLength: 8, autocomplete: 'new-password' }),
    L('Salva', 'Save'), async (body) => {
      await api('/reset-password', { method: 'POST', body: { ...body, token } });
      toast(L('Password cambiata', 'Password changed'));
      navigate('/login');
    }));
}
