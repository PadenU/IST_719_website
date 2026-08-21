# IST 719 backend deployment

The course site stays on GitHub Pages. AWS runs PostgreSQL, Auth, REST, and
Storage behind an HTTPS Caddy reverse proxy.

## Server layout

- `/opt/ist719/supabase`: official self-hosted Supabase Docker configuration
- `/opt/ist719/edge`: Caddy HTTPS proxy configuration
- `/opt/ist719/backups`: compressed PostgreSQL dumps (mode `0600`)

The production `.env` files remain on the server and must not be committed.
The anon key in `docs/javascripts/backend-config.js` is intentionally public;
the service-role key and database password must stay private.

## Operations

Start or reconcile only the services used by this project:

```bash
/opt/ist719/start-backend.sh
```

Do not run a bare `docker compose up -d` in the Supabase directory; that would
also recreate the unused Realtime, Functions, and Supavisor containers.

Create a database backup:

```bash
/opt/ist719/backup-database.sh
```

Run the deployment test:

```bash
/opt/ist719/test-backend.sh
```

To replace the temporary `sslip.io` hostname with a permanent API domain,
point the domain's DNS A record at the EC2 public IP, update `API_HOST` in
`/opt/ist719/edge/.env`, rerun `bootstrap-supabase.sh` with the new HTTPS URL,
and update `docs/javascripts/backend-config.js`.
