import { h, L, api, view, state, guard, navigate, toast, markdown, card } from './js/core.js';
import { loginPage, registerPage, forgotPage, resetPage } from './js/auth.js';
import { newSharePage, guestUploadPage } from './js/upload.js';
import { sharesPage, sharePage, requestsPage, logsPage } from './js/shares.js';
import { accountPage, usersPage, configPage } from './js/settings.js';

const top_ = document.getElementById('top');
const foot = document.getElementById('foot');

const GEAR = 'M19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-1.7-1L15 3.5H11l-.4 2.5a7.6 7.6 0 0 0-1.7 1l-2.4-1-2 3.4L6.6 11a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-1c.5.4 1.1.7 1.7 1l.4 2.5h4l.4-2.5c.6-.3 1.2-.6 1.7-1l2.4 1 2-3.4zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z';
function gear() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '1 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', GEAR);
  svg.append(path);
  return svg;
}

function chrome() {
  const { me } = state;
  const link = (href, ...label) => h('a', {
    href, 'data-nav': '', 'aria-current': location.pathname === href ? 'page' : null,
  }, ...label);
  // solo icona: il nome resta per chi usa lettori di schermo e nel suggerimento
  const settings = () => h('a', {
    href: '/settings/account', 'data-nav': '', className: 'icon-link',
    title: L('Impostazioni', 'Settings'), 'aria-label': L('Impostazioni', 'Settings'),
    'aria-current': location.pathname.startsWith('/settings') ? 'page' : null,
  }, gear());
  top_.replaceChildren(
    h('a', { className: 'brand', href: '/', 'data-nav': '' }, h('img', { src: '/logo', alt: '', width: 28, height: 28 }), me.appName),
    h('nav', {}, me.user
      ? [link('/', L('Carica', 'Upload')), link('/shares', L('Condivisioni', 'Shares')), link('/requests', L('Richiedi file', 'Request files')),
        link('/logs', L('Registro', 'Log')), settings(),
        h('button', {
          className: 'ghost small',
          onclick: guard(async () => {
            const { redirect } = await api('/logout', { method: 'POST' });
            if (redirect) location.assign(redirect);
            else navigate('/');
          }),
        }, L('Esci', 'Sign out'))]
      : [me.allowUnauthenticatedShares && link('/upload', L('Carica', 'Upload')), link('/login', L('Accedi', 'Sign in'))].filter(Boolean)));

  const legal = me.legal;
  const notice = (text, body, url, page) => (body ? h('a', { href: page, 'data-nav': '' }, text)
    : url ? h('a', { href: url, target: '_blank', rel: 'noreferrer' }, text) : null);
  foot.replaceChildren(...[
    h('a', { className: 'credit', href: 'https://dph.ovh', target: '_blank', rel: 'noreferrer' },
      h('img', { src: '/dph.svg', alt: '', width: 32, height: 32 }), L('Creato da dph.ovh', 'Created by dph.ovh')),
    legal && notice(L('Informativa', 'Imprint'), legal.imprintText, legal.imprintUrl, '/imprint'),
    legal && notice('Privacy', legal.privacyPolicyText, legal.privacyPolicyUrl, '/privacy'),
  ].filter(Boolean));
}

function homePage() {
  view.append(h('div', { className: 'hero' },
    h('h1', {}, state.me.appName),
    h('p', {}, L('Condividi file con un link, senza limiti imposti da altri.', 'Share files with a link, on your own server.')),
    h('a', { className: 'button', href: '/login', 'data-nav': '' }, L('Accedi', 'Sign in'))));
}

function route(path) {
  const { me } = state;
  const [, a, b, c] = path.split('/');
  const user = !!me.user;
  if (a === 's' && b) return () => sharePage(encodeURIComponent(b));
  if (a === 'upload' && b) return () => guestUploadPage(encodeURIComponent(b));
  if ((a === 'imprint' || a === 'privacy') && me.legal) {
    return () => view.append(card(markdown(me.legal[a === 'imprint' ? 'imprintText' : 'privacyPolicyText'])));
  }
  if (a === 'upload') return user || me.allowUnauthenticatedShares ? newSharePage : loginPage;
  if (!user) {
    if (a === 'register' && me.allowRegistration) return registerPage;
    if (a === 'forgot-password' && me.mail) return forgotPage;
    if (a === 'reset-password' && b) return () => resetPage(b);
    if (!a) return me.showHomePage ? homePage : me.allowUnauthenticatedShares ? newSharePage : loginPage;
    return loginPage;
  }
  if (a === 'reset-password' && b) return () => resetPage(b);
  if (a === 'settings') {
    if (b === 'users' && me.user.isAdmin) return usersPage;
    if (b === 'config' && c && me.user.isAdmin) return () => configPage(encodeURIComponent(c));
    return accountPage;
  }
  return { shares: sharesPage, requests: requestsPage, logs: logsPage }[a] || newSharePage;
}

let renderId = 0;
let chain = Promise.resolve();
async function render() {
  const current = ++renderId;
  // una pagina alla volta: due disegni insieme si mescolerebbero
  chain = chain.then(async () => {
    if (current !== renderId) return;
    try {
      state.me = await api('/me');
      if (state.me.user && ['/login', '/register'].includes(location.pathname)) history.replaceState(null, '', '/');
      document.title = state.me.appName;
      chrome();
      view.replaceChildren();
      const section = location.pathname.split('/')[1];
      view.className = section === 'logs' || section === 'settings' ? 'wide' : '';
      await route(location.pathname)();
    } catch (e) {
      toast(e.message);
    }
  });
  await chain;
}
state.render = render;

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-nav]');
  if (!a || e.metaKey || e.ctrlKey || e.button !== 0) return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
// un file trascinato fuori dall'area non deve sostituire la pagina
for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => e.preventDefault());
window.addEventListener('popstate', render);
render();
