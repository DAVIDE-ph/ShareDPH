![ShareDPH logo](https://raw.githubusercontent.com/DAVIDE-ph/ShareDPH/main/docs/logo.png)

# ShareDPH

**English** · [Italiano](README.it.md)

Self-hosted file sharing with a full download log and optional signature before download.
Inspired by [Pingvin Share](https://github.com/stonith404/pingvin-share); written from scratch.

## Features

- Sign-in required to upload, not to download
- Chunked uploads, custom links, password, expiration, download limit, zip
- Optional **name, surname and drawn signature** before download
- **Who downloaded**: date, IP, browser, system, file, outcome, signature; CSV export
- "Request files" links, users, two-factor authentication (TOTP)
- SMTP, social login (GitHub, Google, Microsoft, Discord, OpenID Connect), LDAP, S3, legal pages
- Interface in Italian and English, light and dark theme

## Quick start

```bash
docker run -d --name sharedph -p 3000:3000 -v sharedph-data:/data \
  -e ADMIN_PASSWORD='choose-a-strong-password' \
  -e APP_URL=http://localhost:3000 \
  --restart unless-stopped datuuu2/sharedph:latest
```

Open http://localhost:3000 and sign in as `admin`.

## Documentation

- [Manual (English)](docs/MANUAL.en.md)
- [Manuale (italiano)](docs/MANUAL.it.md)

## Development

```bash
npm install
npm start   # data in ./data
npm test
```

## License

[MIT](LICENSE) © dph.ovh. Free to use, modify and redistribute.
