![ShareDPH logo](https://raw.githubusercontent.com/DAVIDE-ph/ShareDPH/main/docs/logo.png)

# ShareDPH

Self-hosted file sharing with a full download log and optional signature before download.
Condivisione file self-hosted con registro dei download e firma facoltativa.

Source, license (MIT) and full manuals: https://github.com/DAVIDE-ph/ShareDPH

Platforms: `linux/amd64`, `linux/arm64`.

## Install (English)

1. Create a folder with `docker-compose.yml`:

```yaml
services:
  sharedph:
    image: datuuu2/sharedph:latest
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      ADMIN_PASSWORD: "${ADMIN_PASSWORD}"
      APP_URL: "http://localhost:3000"
    volumes:
      - sharedph-data:/data
volumes:
  sharedph-data:
```

2. Add a `.env` file with `ADMIN_PASSWORD=your-strong-password`.
3. Run `docker compose up -d`.
4. Open http://localhost:3000 and sign in as `admin`.

Online: set `APP_URL` to your public address, use HTTPS through a reverse proxy and set `TRUST_PROXY=1`.
Update: `docker compose pull && docker compose up -d`. Backup: the `/data` volume.

[Full manual](https://github.com/DAVIDE-ph/ShareDPH/blob/main/docs/MANUAL.en.md)

## Installazione (italiano)

1. Crea una cartella con il file `docker-compose.yml` qui sopra.
2. Aggiungi un file `.env` con `ADMIN_PASSWORD=una-password-robusta`.
3. Esegui `docker compose up -d`.
4. Apri http://localhost:3000 ed entra come `admin`.

Online: imposta `APP_URL` con l'indirizzo pubblico, usa HTTPS tramite un reverse proxy e metti `TRUST_PROXY=1`.
Aggiornamento: `docker compose pull && docker compose up -d`. Backup: il volume `/data`.

[Manuale completo](https://github.com/DAVIDE-ph/ShareDPH/blob/main/docs/MANUAL.it.md)
