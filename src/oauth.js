// Accesso con GitHub, Google, Microsoft, Discord e provider OpenID Connect generici.
import crypto from 'node:crypto';
import jmespath from 'jmespath';
import { setting, appUrl } from './settings.js';
import { fail } from './http.js';

export const PROVIDERS = {
  github: 'GitHub', google: 'Google', microsoft: 'Microsoft', discord: 'Discord', oidc: 'OpenID Connect',
};
export const enabledProviders = () => Object.keys(PROVIDERS).filter((p) =>
  setting(`oauth.${p}-enabled`) && setting(`oauth.${p}-clientId`) && (p !== 'oidc' || setting('oauth.oidc-discoveryUri')));

export const redirectUri = (p) => `${appUrl()}/api/oauth/${p}/callback`;

async function getJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { Accept: 'application/json', 'User-Agent': 'share-app', ...options.headers },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} ha risposto ${res.status}`);
  return res.json();
}

async function endpoints(p) {
  if (p === 'github') {
    return {
      authorization_endpoint: 'https://github.com/login/oauth/authorize',
      token_endpoint: 'https://github.com/login/oauth/access_token',
      scope: 'read:user user:email',
    };
  }
  if (p === 'discord') {
    return {
      authorization_endpoint: 'https://discord.com/oauth2/authorize',
      token_endpoint: 'https://discord.com/api/oauth2/token',
      scope: setting('oauth.discord-limitedGuild') ? 'identify email guilds' : 'identify email',
    };
  }
  const discovery = p === 'google'
    ? 'https://accounts.google.com/.well-known/openid-configuration'
    : p === 'microsoft'
      ? `https://login.microsoftonline.com/${encodeURIComponent(setting('oauth.microsoft-tenant'))}/v2.0/.well-known/openid-configuration`
      : setting('oauth.oidc-discoveryUri');
  return { ...await getJson(discovery), scope: p === 'oidc' ? setting('oauth.oidc-scope') : 'openid email profile' };
}

export async function authorizationUrl(p, { state, nonce, verifier }) {
  const ep = await endpoints(p);
  const url = new URL(ep.authorization_endpoint);
  url.search = new URLSearchParams({
    ...Object.fromEntries(url.searchParams),
    client_id: setting(`oauth.${p}-clientId`),
    redirect_uri: redirectUri(p),
    response_type: 'code',
    scope: ep.scope,
    state,
    nonce,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  return url.toString();
}

const denied = () => fail(403, 'Accesso non consentito per questo account', 'This account is not allowed');

// Scambia il codice e restituisce { subject, username, email, emailVerified, isAdmin, idToken }.
export async function identify(p, code, { nonce, verifier }) {
  const ep = await endpoints(p);
  const clientId = setting(`oauth.${p}-clientId`);
  const token = await getJson(ep.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: redirectUri(p), code_verifier: verifier,
      client_id: clientId, client_secret: setting(`oauth.${p}-clientSecret`),
    }),
  });
  const auth = { headers: { Authorization: `Bearer ${token.access_token}` } };

  if (p === 'github') {
    const user = await getJson('https://api.github.com/user', auth);
    const emails = await getJson('https://api.github.com/user/emails', auth);
    const email = emails.find((e) => e.primary && e.verified)?.email || '';
    return { subject: String(user.id), username: user.login, email, isAdmin: null };
  }
  if (p === 'discord') {
    const user = await getJson('https://discord.com/api/users/@me', auth);
    const users = setting('oauth.discord-limitedUsers').split(',').map((s) => s.trim()).filter(Boolean);
    if (users.length && !users.includes(user.id)) denied();
    const guild = setting('oauth.discord-limitedGuild');
    if (guild && !(await getJson('https://discord.com/api/users/@me/guilds', auth)).some((g) => g.id === guild)) denied();
    return { subject: user.id, username: user.username, email: user.verified ? user.email || '' : '', isAdmin: null };
  }

  // L'ID token arriva direttamente dal provider su TLS: bastano i controlli sui campi.
  const claims = JSON.parse(Buffer.from(String(token.id_token).split('.')[1], 'base64url').toString());
  const issuer = ep.issuer?.replace('{tenantid}', claims.tid);
  if (claims.iss !== issuer || ![claims.aud].flat().includes(clientId) || claims.nonce !== nonce
    || !(claims.exp * 1000 > Date.now())) denied();
  const extra = ep.userinfo_endpoint ? await getJson(ep.userinfo_endpoint, auth) : {};
  const info = { ...(extra.sub === claims.sub ? extra : {}), ...claims };

  let isAdmin = null;
  const rolePath = p === 'oidc' && setting('oauth.oidc-rolePath');
  if (rolePath) {
    const roles = [jmespath.search(info, rolePath) ?? []].flat();
    const general = setting('oauth.oidc-roleGeneralAccess');
    const admin = setting('oauth.oidc-roleAdminAccess');
    if (general && !roles.includes(general) && !(admin && roles.includes(admin))) denied();
    if (admin) isAdmin = roles.includes(admin);
  }
  const claim = p === 'oidc' && setting('oauth.oidc-usernameClaim');
  return {
    subject: String(claims.sub),
    username: String((claim && info[claim]) || info.preferred_username || info.name || info.email || 'utente'),
    email: info.email && info.email_verified !== false ? String(info.email) : '',
    isAdmin,
    idToken: token.id_token,
  };
}

export async function signOutUrl(idToken) {
  const ep = await endpoints('oidc');
  if (!ep.end_session_endpoint) return null;
  const url = new URL(ep.end_session_endpoint);
  url.searchParams.set('id_token_hint', idToken);
  url.searchParams.set('post_logout_redirect_uri', `${appUrl()}/`);
  return url.toString();
}
