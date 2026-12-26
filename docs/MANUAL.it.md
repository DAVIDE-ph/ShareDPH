# ShareDPH — Manuale

## 1. Installazione

Serve Docker (server Linux, oppure Docker Desktop su Mac/Windows). Immagini: `linux/amd64` e `linux/arm64`.

### Docker Compose (consigliato)

Crea una cartella con questo `docker-compose.yml`:

```yaml
services:
  sharedph:
    image: datuuu2/sharedph:latest
    container_name: sharedph
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      ADMIN_USER: admin
      ADMIN_PASSWORD: "${ADMIN_PASSWORD}"
      APP_URL: "http://localhost:3000"   # indirizzo pubblico del sito
    volumes:
      - sharedph-data:/data
volumes:
  sharedph-data:
```

Scrivi `ADMIN_PASSWORD=la-tua-password` in un file `.env` accanto, poi:

```bash
docker compose up -d
```

Se lasci la password vuota ne viene generata una: la leggi con `docker compose logs sharedph`.

### Variabili d'ambiente

| Variabile | Default | Significato |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / generata | Primo amministratore (solo al primo avvio) |
| `APP_URL` | `http://localhost:3000` | Indirizzo pubblico, usato in email e login social |
| `APP_NAME` | `ShareDPH` | Nome del sito |
| `MAX_SHARE_SIZE_MB` | `2048` | Dimensione massima iniziale per condivisione |
| `MAX_FILES` | `100` | File per condivisione |
| `LOG_RETENTION_DAYS` | `0` | Cancella registro e firme dopo N giorni (0 = mai) |
| `TRUST_PROXY` | `false` | Metti `1` dietro un reverse proxy |
| `ALLOW_PASSWORD_LOGIN` | `false` | Emergenza: riabilita l'accesso con password |

I valori modificabili anche dalle Impostazioni sono solo quelli iniziali.

### Reverse proxy e HTTPS

Se il sito è raggiungibile da internet usa HTTPS. Imposta `TRUST_PROXY=1` e fai inviare al proxy
`X-Forwarded-For` e `X-Forwarded-Proto`. Senza proxy lascia `false`, altrimenti un visitatore può falsificare
il proprio IP. Con Nginx servono anche:

```nginx
client_max_body_size 0;
proxy_request_buffering off;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
```

Con Docker Desktop il registro mostra l'IP interno di Docker; su un server Linux quello reale.

### Aggiornamento e backup

```bash
docker compose pull && docker compose up -d
```

Tutto (database, file, logo) sta nel volume `/data`. Per il backup ferma il container e copialo.

## 2. Come si usa

**Condividere.** Accedi, apri *Carica*, aggiungi i file, imposta giorni di disponibilità, limite di download,
password e richiesta di firma, poi *Carica e crea link*.

**Scaricare.** Si apre il link, senza account. Se richiesto si inserisce la password, poi nome, cognome e
firma. La firma vale un'ora in quel browser.

**Chi ha scaricato.** In *Condivisioni* premi *Chi ha scaricato* sulla riga. *Registro* mostra tutti gli
eventi ed esporta in CSV.

**Richiedi file.** Crea un link con cui altri ti inviano file. Per farlo usare anche a chi non ha un account
attiva *Impostazioni → Condivisioni → Ospiti nei link “Richiedi file”*.

**Impostazioni (⚙).** Il mio account (email, password, 2FA, lingua, tema). Gli amministratori hanno anche
utenti e configurazione: Generale, Email, Condivisioni, SMTP, Login social, LDAP, S3, Legale, Cache.
Imposta *Generale → URL dell'app* prima di usare email o login social; gli URL di reindirizzamento sono
indicati nella pagina del login social.

## 3. Privacy e sicurezza

IP, browser, nome e firma sono dati personali: avvisa i visitatori, pubblica un'informativa
(*Impostazioni → Legale*) e imposta una durata di conservazione. La firma disegnata non verifica l'identità e
non è una firma elettronica qualificata. Le password di SMTP, LDAP, S3 e OAuth sono salvate nel database:
proteggi i backup.
