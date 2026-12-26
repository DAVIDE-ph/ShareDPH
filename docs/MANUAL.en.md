# ShareDPH — Manual

## 1. Installation

You need Docker (Linux server, or Docker Desktop on Mac/Windows). Images: `linux/amd64` and `linux/arm64`.

### Docker Compose (recommended)

Create a folder with this `docker-compose.yml`:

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
      APP_URL: "http://localhost:3000"   # public address of the site
    volumes:
      - sharedph-data:/data
volumes:
  sharedph-data:
```

Put `ADMIN_PASSWORD=your-password` in a `.env` file next to it, then:

```bash
docker compose up -d
```

If you leave the password empty, one is generated: read it with `docker compose logs sharedph`.

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / generated | First administrator (first start only) |
| `APP_URL` | `http://localhost:3000` | Public address, used in emails and social login |
| `APP_NAME` | `ShareDPH` | Site name |
| `MAX_SHARE_SIZE_MB` | `2048` | Initial maximum size per share |
| `MAX_FILES` | `100` | Files per share |
| `LOG_RETENTION_DAYS` | `0` | Delete log and signatures after N days (0 = keep) |
| `TRUST_PROXY` | `false` | Set `1` behind one reverse proxy |
| `ALLOW_PASSWORD_LOGIN` | `false` | Emergency: re-enable password sign-in |

Values also editable in Settings are only initial defaults.

### Reverse proxy and HTTPS

Use HTTPS when exposed to the internet. Set `TRUST_PROXY=1` and make the proxy send `X-Forwarded-For` and
`X-Forwarded-Proto`. Without a proxy leave it `false`, or visitors could fake their IP. Nginx also needs:

```nginx
client_max_body_size 0;
proxy_request_buffering off;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
```

With Docker Desktop the log shows Docker's internal IP; on a Linux server it shows the real one.

### Update and backup

```bash
docker compose pull && docker compose up -d
```

Everything (database, files, logo) is in the `/data` volume. Stop the container and copy it to back up.

## 2. Using it

**Share files.** Sign in, open *Upload*, add files, set days of availability, download limit, password and
whether a signature is required, then *Upload and create link*.

**Download.** Open the link. No account needed. If requested, enter the password, then name, surname and
signature. A signature is valid for one hour in that browser.

**Who downloaded.** In *Shares*, press *Who downloaded* on a row. *Log* shows every event and exports CSV.

**Request files.** Create a link others use to send you files. To let people without an account use it,
enable *Settings → Shares → Guests on “Request files” links*.

**Settings (⚙).** My account (email, password, 2FA, language, theme). Administrators also get users and
site configuration: General, Email, Shares, SMTP, Social login, LDAP, S3, Legal, Cache.
Set *General → App URL* before using email or social login; redirect URLs are listed on the social login page.

## 3. Privacy and security

IP address, browser, name and signature are personal data: tell your visitors, publish a privacy notice
(*Settings → Legal*) and set a retention period. A drawn signature does not verify identity and is not a
qualified electronic signature. SMTP, LDAP, S3 and OAuth secrets are stored in the database: protect backups.
