import { Client } from 'ldapts';
import { setting } from './settings.js';

const escapeFilter = (s) => s.replace(/[\\*()\0]/g, (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
const first = (v) => String((Array.isArray(v) ? v[0] : v) ?? '');

// Restituisce { dn, email, isAdmin } se le credenziali sono valide, altrimenti null.
export async function ldapLogin(username, password) {
  // una password vuota farebbe un bind anonimo, che il server accetta
  if (!username || !password) return null;
  const client = new Client({ url: setting('ldap.url'), timeout: 10000, connectTimeout: 10000 });
  try {
    await client.bind(setting('ldap.bindDn'), setting('ldap.bindPassword'));
    const memberOf = setting('ldap.fieldNameMemberOf');
    const mailField = setting('ldap.fieldNameEmail');
    const { searchEntries } = await client.search(setting('ldap.searchBase'), {
      filter: setting('ldap.searchQuery').replaceAll('%username%', () => escapeFilter(username)),
      attributes: [memberOf, mailField],
      sizeLimit: 2,
    });
    if (searchEntries.length !== 1) return null;
    const entry = searchEntries[0];
    try { await client.bind(entry.dn, password); } catch { return null; }
    const admin = setting('ldap.adminGroups').toLowerCase();
    const groups = [entry[memberOf] ?? []].flat().map((g) => String(g).toLowerCase());
    return { dn: entry.dn, email: first(entry[mailField]), isAdmin: admin ? groups.includes(admin) : null };
  } finally {
    await client.unbind().catch(() => {});
  }
}
