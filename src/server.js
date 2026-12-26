import { config } from './config.js';
import { setting } from './settings.js';
import { db, run } from './db.js';
import { createApp, ensureAdmin, cleanup } from './app.js';

await ensureAdmin();
// download rimasti a metà per un riavvio
run("UPDATE logs SET outcome = 'interrotto' WHERE outcome = 'in corso'");
const tidy = () => cleanup().catch((e) => console.error('Pulizia:', e.message));
tidy();
setInterval(tidy, 10 * 60 * 1000).unref();

const server = createApp().listen(config.port, () => {
  console.log(`${setting('general.appName')} in ascolto sulla porta ${config.port}, dati in ${config.dataDir}`);
});
// upload grandi su connessioni lente: niente limite di 5 minuti sull'intera richiesta
server.requestTimeout = 0;

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close();
    server.closeAllConnections();
    setImmediate(() => { db.close(); process.exit(0); });
  });
}
