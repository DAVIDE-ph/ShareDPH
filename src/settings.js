// Configurazione del sito: un'unica tabella di campi usata da server e pagina di amministrazione.
import { config } from './config.js';
import { all, run } from './db.js';

// [tipo, default, [etichetta it, en], [descrizione it, en], opzioni]
const f = (type, def, label, desc = ['', ''], opts = {}) => ({ type, def, label, desc, ...opts });
const secret = { obscured: true };

const provider = (id, name) => ({
  [`${id}-enabled`]: f('boolean', false, [name, name], [`Abilita l'accesso con ${name}`, `Enable sign-in with ${name}`]),
  [`${id}-clientId`]: f('string', '', [`${name} Client ID`, `${name} Client ID`]),
  [`${id}-clientSecret`]: f('string', '', [`${name} Client secret`, `${name} Client secret`], ['', ''], secret),
});

const mail = (id, what, subject, message, vars) => ({
  [`${id}Subject`]: f('string', subject, [`Oggetto: ${what[0]}`, `Subject: ${what[1]}`]),
  [`${id}Message`]: f('text', message, [`Testo: ${what[0]}`, `Message: ${what[1]}`],
    [`Variabili: ${vars}`, `Variables: ${vars}`]),
});

export const categories = {
  general: {
    title: ['Generale', 'General'],
    fields: {
      appName: f('string', 'ShareDPH', ['Nome dell’app', 'App name']),
      appUrl: f('string', 'http://localhost:3000', ['URL dell’app', 'App URL'],
        ['Indirizzo pubblico del sito: usato nelle email e nel social login', 'Public address of the site, used in emails and social login']),
      secureCookies: f('boolean', false, ['Cookie sicuri', 'Secure cookies'],
        ['Se attivo, l’accesso funziona solo in HTTPS', 'When enabled, sign-in works over HTTPS only']),
      showHomePage: f('boolean', true, ['Mostra home page', 'Show home page'],
        ['Pagina di presentazione per chi non ha fatto l’accesso', 'Landing page for signed-out visitors']),
      sessionDuration: f('timespan', '3 months', ['Durata della sessione', 'Session duration']),
    },
  },
  email: {
    title: ['Email', 'Email'],
    fields: {
      enableShareEmailRecipients: f('boolean', false, ['Invio del link ai destinatari', 'Email share recipients'],
        ['Permette di spedire il link per email. Richiede SMTP', 'Allows sending the link by email. Requires SMTP']),
      ...mail('shareRecipients', ['condivisione', 'share'], 'File condivisi con te',
        'Ciao!\n\n{creator} ({creatorEmail}) ha condiviso dei file con te:\n{shareUrl}\n\nScadenza: {expires}\n\n{desc}',
        '{creator} {creatorEmail} {shareUrl} {desc} {expires}'),
      ...mail('reverseShare', ['file ricevuti', 'files received'], 'Hai ricevuto dei file',
        'Ciao!\n\nQualcuno ha usato il tuo link di richiesta file:\n{shareUrl}', '{shareUrl}'),
      ...mail('resetPassword', ['recupero password', 'password reset'], 'Recupero password',
        'Ciao!\n\nPer impostare una nuova password apri questo link (vale un’ora):\n{url}', '{url}'),
      ...mail('invite', ['invito', 'invite'], 'Sei stato invitato',
        'Ciao!\n\nÈ stato creato un account per te.\nAccedi da {url}\nUtente: {email}\nPassword: {password}',
        '{url} {email} {password}'),
    },
  },
  share: {
    title: ['Condivisioni', 'Shares'],
    fields: {
      allowRegistration: f('boolean', false, ['Consenti la registrazione', 'Allow registration'],
        ['Chiunque può crearsi un account', 'Anyone can create an account']),
      allowUnauthenticatedShares: f('boolean', false, ['Condivisioni senza accesso', 'Unauthenticated shares'],
        ['Anche chi non ha fatto l’accesso può caricare file', 'Signed-out visitors can upload files']),
      allowGuestUploads: f('boolean', false, ['Ospiti nei link “Richiedi file”', 'Guests on “Request files” links'],
        ['Se spento, anche per usare quei link serve l’accesso', 'When off, those links require sign-in too']),
      maxExpiration: f('timespan', '0 days', ['Scadenza massima', 'Maximum expiration'],
        ['0 = nessun limite', '0 = no limit']),
      shareIdLength: f('number', 12, ['Lunghezza del link generato', 'Generated link length'], ['', ''], { min: 6, max: 40 }),
      maxSize: f('filesize', 2 * 1024 ** 3, ['Dimensione massima', 'Maximum size'],
        ['Totale per condivisione', 'Total per share'], { min: 1 }),
      zipCompressionLevel: f('number', 1, ['Compressione zip', 'Zip compression'],
        ['Da 0 (nessuna) a 9 (massima)', 'From 0 (none) to 9 (maximum)'], { min: 0, max: 9 }),
      chunkSize: f('filesize', 10 * 1024 ** 2, ['Dimensione dei blocchi', 'Chunk size'],
        ['I file vengono caricati a blocchi (da 256 KB a 100 MB)', 'Files are uploaded in chunks (256 KB to 100 MB)'],
        { min: 256 * 1024, max: 100 * 1024 ** 2 }),
      autoOpenShareModal: f('boolean', false, ['Apri subito le opzioni', 'Open options automatically'],
        ['Dopo la scelta dei file apre la finestra di condivisione', 'Opens the share dialog after picking files']),
    },
  },
  smtp: {
    title: ['SMTP', 'SMTP'],
    fields: {
      enabled: f('boolean', false, ['Abilita', 'Enabled']),
      allowUnauthorizedCertificates: f('boolean', false, ['Accetta certificati non validi', 'Allow invalid certificates'],
        ['Solo per certificati autofirmati', 'Only for self-signed certificates']),
      host: f('string', '', ['Host', 'Host']),
      port: f('number', 587, ['Porta', 'Port'], ['', ''], { min: 1, max: 65535 }),
      email: f('string', '', ['Email mittente', 'Sender email']),
      username: f('string', '', ['Nome utente', 'Username']),
      password: f('string', '', ['Password', 'Password'], ['', ''], secret),
    },
  },
  oauth: {
    title: ['Login tramite social', 'Social login'],
    fields: {
      allowRegistration: f('boolean', false, ['Consenti la registrazione', 'Allow registration'],
        ['Crea l’account al primo accesso social', 'Create the account on first social sign-in']),
      ignoreTotp: f('boolean', false, ['Ignora TOTP', 'Ignore TOTP'],
        ['Non chiede il codice 2FA dopo il social login', 'Skip the 2FA code after social login']),
      disablePassword: f('boolean', false, ['Disabilita accesso con password', 'Disable password sign-in'],
        ['Prima collega il tuo account a un provider', 'Link your own account to a provider first']),
      ...provider('github', 'GitHub'),
      ...provider('google', 'Google'),
      ...provider('microsoft', 'Microsoft'),
      'microsoft-tenant': f('string', 'common', ['Microsoft Tenant', 'Microsoft Tenant']),
      ...provider('discord', 'Discord'),
      'discord-limitedGuild': f('string', '', ['Discord: solo questo server', 'Discord: limit to server'],
        ['ID del server, vuoto = tutti', 'Server ID, empty = everyone']),
      'discord-limitedUsers': f('string', '', ['Discord: solo questi utenti', 'Discord: limit to users'],
        ['ID separati da virgola', 'Comma-separated IDs']),
      ...provider('oidc', 'OpenID Connect'),
      'oidc-discoveryUri': f('string', '', ['OIDC Discovery URI', 'OIDC Discovery URI']),
      'oidc-signOut': f('boolean', false, ['OIDC: esci anche dal provider', 'OIDC: sign out from provider']),
      'oidc-scope': f('string', 'openid email profile', ['OIDC: ambiti', 'OIDC: scopes']),
      'oidc-usernameClaim': f('string', '', ['OIDC: campo nome utente', 'OIDC: username claim']),
      'oidc-rolePath': f('string', '', ['OIDC: percorso dei ruoli', 'OIDC: roles path'], ['Espressione JMESPath', 'JMESPath expression']),
      'oidc-roleGeneralAccess': f('string', '', ['OIDC: ruolo per accedere', 'OIDC: role for access']),
      'oidc-roleAdminAccess': f('string', '', ['OIDC: ruolo amministratore', 'OIDC: admin role']),
    },
  },
  ldap: {
    title: ['LDAP', 'LDAP'],
    fields: {
      enabled: f('boolean', false, ['Abilita LDAP', 'Enable LDAP']),
      url: f('string', '', ['URL del server', 'Server URL'], ['es. ldaps://ldap.esempio.it', 'e.g. ldaps://ldap.example.com']),
      bindDn: f('string', '', ['Bind DN', 'Bind DN']),
      bindPassword: f('string', '', ['Password del bind', 'Bind password'], ['', ''], secret),
      searchBase: f('string', '', ['Base utenti', 'User base']),
      searchQuery: f('string', '(uid=%username%)', ['Ricerca utente', 'User query']),
      adminGroups: f('string', '', ['Gruppo amministratori', 'Admin group'], ['DN del gruppo', 'Group DN']),
      fieldNameMemberOf: f('string', 'memberOf', ['Attributo dei gruppi', 'Groups attribute']),
      fieldNameEmail: f('string', 'mail', ['Attributo email', 'Email attribute']),
    },
  },
  s3: {
    title: ['S3', 'S3'],
    fields: {
      enabled: f('boolean', false, ['Abilitato', 'Enabled'],
        ['I nuovi file vanno su S3 invece che sul disco', 'New files are stored on S3 instead of local disk']),
      endpoint: f('string', '', ['Endpoint', 'Endpoint'], ['Vuoto = AWS', 'Empty = AWS']),
      region: f('string', 'us-east-1', ['Regione', 'Region']),
      bucketName: f('string', '', ['Nome del bucket', 'Bucket name']),
      bucketPath: f('string', '', ['Percorso nel bucket', 'Path in bucket']),
      key: f('string', '', ['Chiave di accesso', 'Access key']),
      secret: f('string', '', ['Chiave segreta', 'Secret key'], ['', ''], secret),
      useChecksum: f('boolean', true, ['Usa checksum', 'Use checksum'],
        ['Disattiva per servizi che non lo supportano', 'Disable for services without support']),
    },
  },
  legal: {
    title: ['Legale', 'Legal'],
    fields: {
      enabled: f('boolean', false, ['Mostra le note legali', 'Show legal notices'], ['Link a piè di pagina', 'Footer links']),
      imprintText: f('text', '', ['Testo dell’informativa', 'Imprint text'], ['Markdown', 'Markdown']),
      imprintUrl: f('string', '', ['URL dell’informativa', 'Imprint URL'], ['Se il testo è vuoto', 'Used when the text is empty']),
      privacyPolicyText: f('text', '', ['Testo privacy', 'Privacy policy text'], ['Markdown', 'Markdown']),
      privacyPolicyUrl: f('string', '', ['URL privacy', 'Privacy policy URL'], ['Se il testo è vuoto', 'Used when the text is empty']),
    },
  },
  cache: {
    title: ['Cache', 'Cache'],
    fields: {
      'redis-enabled': f('boolean', false, ['Redis abilitato', 'Redis enabled'],
        ['Se spento la cache resta in memoria', 'When off, the cache stays in memory']),
      'redis-url': f('string', 'redis://redis:6379', ['URL di Redis', 'Redis URL']),
      ttl: f('number', 60, ['TTL (secondi)', 'TTL (seconds)'], ['', ''], { min: 1, max: 86400 }),
      maxItems: f('number', 1000, ['Numero massimo di elementi', 'Maximum items'], ['In memoria', 'In memory'], { min: 10, max: 100000 }),
    },
  },
};

const UNITS = { minutes: 60e3, hours: 3600e3, days: 86400e3, weeks: 604800e3, months: 30 * 86400e3, years: 365 * 86400e3 };
export function timespanMs(value) {
  const m = /^(\d+) (\w+)$/.exec(value);
  return m && UNITS[m[2]] ? Number(m[1]) * UNITS[m[2]] : NaN;
}

const field = (key) => {
  const [cat, name] = key.split('.');
  return categories[cat]?.fields[name];
};

function parse(def, raw) {
  if (def.type === 'boolean') return raw === 'true';
  if (def.type === 'number' || def.type === 'filesize') return Number(raw);
  return raw;
}

let values = new Map(all('SELECT key, value FROM settings').map((r) => [r.key, r.value]));

export function setting(key) {
  const def = field(key);
  const stored = values.get(`cfg.${key}`);
  if (stored !== undefined) return parse(def, stored);
  return config.defaults[key] ?? def.def;
}

// Restituisce il valore pronto da salvare, o null se non è valido.
export function validate(key, value) {
  const def = field(key);
  if (!def) return null;
  if (def.type === 'boolean') return typeof value === 'boolean' ? String(value) : null;
  if (def.type === 'number' || def.type === 'filesize') {
    const n = Number(value);
    const ok = Number.isInteger(n) && n >= (def.min ?? 0) && n <= (def.max ?? Number.MAX_SAFE_INTEGER);
    return ok ? String(n) : null;
  }
  if (typeof value !== 'string' || value.length > (def.type === 'text' ? 20000 : 500)) return null;
  if (def.type === 'timespan') return Number.isNaN(timespanMs(value)) ? null : value;
  if (/Url$/.test(key) && value && !key.startsWith('cache.')) {
    return /^https?:\/\/[^\s]+$/.test(value) ? value.replace(/\/+$/, '') : null;
  }
  return def.type === 'text' || def.obscured ? value : value.trim();
}

export function save(key, value) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    `cfg.${key}`, value);
  values.set(`cfg.${key}`, value);
}

export const appUrl = () => setting('general.appUrl').replace(/\/+$/, '');
