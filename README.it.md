![ShareDPH logo](https://raw.githubusercontent.com/DAVIDE-ph/ShareDPH/main/docs/logo.png)

# ShareDPH

[English](README.md) · **Italiano**

Condivisione file self-hosted con registro completo dei download e firma facoltativa prima di scaricare.
Ispirata a [Pingvin Share](https://github.com/stonith404/pingvin-share); scritta da zero.

## Funzioni

- Per caricare serve l'accesso, per scaricare no
- Upload a blocchi, link personalizzato, password, scadenza, limite di download, zip
- **Nome, cognome e firma disegnata** prima del download, se richiesti
- **Chi ha scaricato**: data, IP, browser, sistema, file, esito, firma; esportazione CSV
- Link "Richiedi file", utenti, verifica in due passaggi (TOTP)
- SMTP, login social (GitHub, Google, Microsoft, Discord, OpenID Connect), LDAP, S3, note legali
- Interfaccia in italiano e inglese, tema chiaro e scuro

## Avvio rapido

```bash
docker run -d --name sharedph -p 3000:3000 -v sharedph-data:/data \
  -e ADMIN_PASSWORD='scegli-una-password-robusta' \
  -e APP_URL=http://localhost:3000 \
  --restart unless-stopped datuuu2/sharedph:latest
```

Apri http://localhost:3000 ed entra come `admin`.

## Documentazione

- [Manuale (italiano)](docs/MANUAL.it.md)
- [Manual (English)](docs/MANUAL.en.md)

## Sviluppo

```bash
npm install
npm start   # dati in ./data
npm test
```

## Licenza

[MIT](LICENSE) © dph.ovh. Libero uso, modifica e ridistribuzione.
