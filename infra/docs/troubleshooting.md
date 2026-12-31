# Troubleshooting

Diagnosing problems on the production VM. Unless noted otherwise, run the commands there:

```bash
ssh -i <path-to-ssh-key> <user>@<vm-host>
cd /opt/getmentor-infra
```

> Changes made to `.env` or `docker-compose.yml` on the VM are overwritten by the next deploy. Use
> them for emergencies, then make the same change in `.env.production` or in git.

- [Site is down](#site-is-down)
- [Containers](#containers)
- [Networking](#networking)
- [TLS certificates](#tls-certificates)
- [Database](#database)
- [Profile pictures](#profile-pictures)
- [Performance](#performance)
- [Metrics and logs](#metrics-and-logs)
- [Security incident](#security-incident)
- [Asking for help](#asking-for-help)

## Site is down

1. Can you connect to the VM? If not, check it in the Yandex Cloud console. The serial console works
   without SSH.
2. See what's running, and why something isn't:

   ```bash
   docker-compose ps -a
   docker-compose logs --tail=100 traefik frontend backend
   ```

3. Did it start after a deploy? [Roll back](../DEPLOYMENT.md#rolling-back).
4. Otherwise restart the affected service:

   ```bash
   docker-compose restart backend
   ```

## Containers

### A container won't start or keeps restarting

```bash
docker-compose ps -a
docker-compose logs --tail=50 <service>
docker inspect <container> --format '{{.State.ExitCode}} {{.State.OOMKilled}} {{.RestartCount}}'
```

| Symptom | Likely cause |
|---------|--------------|
| Backend logs `Failed to load configuration` | A required variable is missing; the message names it. See [Backend variables](../ENVIRONMENT_VARIABLES.md#backend-variables) |
| Backend never starts, `getmentor-migrate` exited with an error | Failed migration: `docker logs getmentor-migrate` |
| Frontend never starts | It waits for the backend to be healthy, so fix the backend first |
| `OOMKilled` is `true` | The container reached its `mem_limit` |
| Traefik can't bind port 80 or 443 | Another process uses it: `sudo lsof -i :80 -i :443` |

After changing `.env`, apply it with `docker-compose up -d`. `docker-compose restart` keeps the old
values.

### Health check fails

```bash
docker exec getmentor-frontend curl -v http://localhost:3000/api/healthcheck
docker exec getmentor-backend curl -v http://localhost:8081/api/healthcheck
```

The application ports aren't published on the VM, so `curl localhost:3000` on the VM itself doesn't
work.

### Image pull is denied

`deploy.sh` and `rollback.sh` log in to the registry for you. To do it by hand, run this from your
machine, so that the key isn't saved on the VM:

```bash
ssh -i <path-to-ssh-key> <user>@<vm-host> \
  "docker login --username json_key --password-stdin cr.yandex" < <path-to-service-account-key>.json
```

If the login works but the pull says that the image isn't found, that tag was never pushed for that
service.

### Containers run an old version

```bash
docker ps --format '{{.Names}} {{.Image}}'
grep IMAGE_TAG .env
```

`FRONTEND_IMAGE_TAG` and `BACKEND_IMAGE_TAG` decide which version runs. `IMAGE_TAG` is ignored when
they're set. If they're right but the containers aren't, run `docker-compose up -d`.

### Disk is full

```bash
df -h
docker system df
docker image prune -a    # removes images that no container uses
```

Older versions are downloaded again if you roll back to them. Don't add `--volumes` to a prune
command: volumes hold certificates and logs.

## Networking

### Frontend can't reach the backend

```bash
docker-compose ps backend
docker exec getmentor-frontend curl -fs http://backend:8081/api/healthcheck
docker exec getmentor-frontend printenv NEXT_PUBLIC_GO_API_URL    # http://backend:8081
docker network inspect getmentor-infra_getmentor-network
```

If the backend is healthy but requests are rejected, check that `GO_API_INTERNAL_TOKEN` and
`INTERNAL_MENTORS_API` have the same value.

### Containers can't reach external services

```bash
docker exec getmentor-backend getent hosts storage.yandexcloud.net
docker exec getmentor-backend curl -I https://storage.yandexcloud.net
```

If names don't resolve, compare with the VM itself. If only containers are affected, set `dns` in
`/etc/docker/daemon.json` and restart Docker. If nothing gets out, check the outbound rules of the
security group.

## TLS certificates

Traefik gets certificates from Let's Encrypt through a DNS challenge in Cloudflare, and renews them
automatically. Port 80 isn't involved.

```bash
docker-compose logs traefik | grep -i acme
echo | openssl s_client -servername <domain> -connect <domain>:443 2>/dev/null \
  | openssl x509 -noout -subject -dates
```

| Problem | Solution |
|---------|----------|
| Cloudflare authentication error | Check that `CLOUDFLARE_DNS_API_TOKEN` is valid and can edit the zone |
| Invalid contact email | Set a real address in `LETSENCRYPT_EMAIL` |
| Rate limited | Wait. While testing, uncomment the staging `caserver` line in `docker-compose.yml` |
| Site opens at the wrong server | Fix the DNS records: `dig <domain>` |

To request a certificate from scratch, delete the stored ones. This counts towards the Let's Encrypt
rate limits, so use it as a last resort:

```bash
docker-compose stop traefik
sudo rm /var/lib/docker/volumes/traefik-letsencrypt-certificates/_data/acme.json
docker-compose up -d --no-deps traefik
```

## Database

PostgreSQL is a managed service outside the VM. Start with the backend logs:

```bash
docker-compose logs backend | grep -i database
```

The backend image has no `psql`, but the `backup` container does:

```bash
docker exec getmentor-backup sh -c 'psql "$BACKUP_DATABASE_URL" -c "SELECT 1"'
```

It uses `DATABASE_URL` unless `BACKUP_DATABASE_URL` is set.

| Problem | Solution |
|---------|----------|
| Connection refused or timeout | Check the cluster status and its security group, and the host and port in `DATABASE_URL` |
| Authentication failed | Check the user and password. Special characters in the password must be URL-encoded |
| Certificate error | The backend trusts the CA in [`api/certs`](../../api/certs). Use the cluster's own host name, not an IP address |
| Too many connections | The backend opens up to 20. Look for other clients of the same database |
| Migration failed | `docker logs getmentor-migrate`, and [api/MIGRATIONS.md](../../api/MIGRATIONS.md) |

To restore data, see [Database backups](../README.md#database-backups). Before restoring, stop the
services that write to the database:

```bash
docker-compose stop frontend backend
```

## Profile pictures

Pictures are stored in Yandex Object Storage. The backend uploads them, and browsers load them
directly.

```bash
docker-compose logs backend | grep -i -E "storage|yandex"
docker exec getmentor-backend printenv YANDEX_STORAGE_BUCKET_NAME YANDEX_STORAGE_ENDPOINT YANDEX_STORAGE_REGION
```

- **Uploads fail**: check that `YANDEX_STORAGE_ACCESS_KEY_ID` and `YANDEX_STORAGE_SECRET_ACCESS_KEY`
  are set and can write to the bucket. Without them the backend starts with uploads disabled.
- **Pictures don't load**: the address is built into the frontend image from
  `NEXT_PUBLIC_CDN_ENDPOINT`, `NEXT_PUBLIC_YANDEX_STORAGE_ENDPOINT` and
  `NEXT_PUBLIC_YANDEX_STORAGE_BUCKET`. After fixing them, deploy the frontend again. Images built by
  the GitHub Actions workflow [don't have these values](../DEPLOYMENT.md#github-actions).

## Performance

```bash
docker stats --no-stream
free -h
```

In Grafana, the [dashboards](../grafana/README.md) show where the time goes. These queries are a
good start, for example with `service_name="getmentor-api"` or `"getmentor-frontend"`:

```promql
# Requests per second by route
sum by (http_route) (rate(http_server_request_total{service_name="getmentor-api"}[5m]))

# P95 latency by route
histogram_quantile(0.95, sum by (le, http_route) (rate(http_server_request_duration_seconds_bucket{service_name="getmentor-api"}[5m])))

# Server errors per second
sum(rate(http_server_request_total{service_name="getmentor-api",http_response_status_code=~"5.."}[5m]))

# P95 storage latency by operation
histogram_quantile(0.95, sum by (le, operation) (rate(yandex_storage_operation_duration_seconds_bucket[5m])))
```

- **Memory keeps growing**: restart the service, then compare heap metrics over time. Limits are set
  by `mem_limit` in `docker-compose.yml`.
- **High CPU or latency in the backend**: with `O11Y_PROFILING_ENABLED=true`, profiles are available
  in Grafana Pyroscope.
- **Mentor data is out of date**: the backend caches mentors for `MENTOR_CACHE_TTL` seconds, 600 by
  default.

## Metrics and logs

Alloy scrapes metrics and tails the log files that the frontend, backend and backup containers write
to shared volumes. If something is missing in Grafana Cloud, start here:

```bash
docker-compose logs --tail=200 alloy | grep -i -E "error|warn"
docker exec getmentor-frontend curl -s http://alloy:12345/metrics | grep alloy_build_info
```

| Problem | Check |
|---------|-------|
| Nothing arrives | `GCLOUD_*` variables, and that the API key hasn't expired |
| No frontend metrics | `METRICS_AUTH_TOKEN` is set. Otherwise `/api/metrics` refuses the scrape |
| No logs | The files exist: `docker exec getmentor-backend ls -la /app/logs`, same path in the frontend |
| No traces | `GCLOUD_HOSTED_TRACES_URL` ends with `/otlp`, and `GCLOUD_HOSTED_TRACES_ID` is set |
| No database query details | `alloy-secrets/` contains `postgres_secret_getmentor` and `CA.pem`. `deploy.sh` creates them when `POSTGRES_OBS_DSN` is set |
| No Yandex Cloud metrics | `YANDEX_FOLDER_ID`, `YANDEX_MONITORING_API_KEY` and `YANDEX_MANAGED_PROMETHEUS_WORKSPACE_ID` |

To check the syntax of `alloy/config.alloy` before deploying, run this in `infra/`. Use the image
version from `docker-compose.yml`:

```bash
docker run --rm -v "$PWD/alloy:/etc/alloy:ro" grafana/alloy:<version> \
  fmt /etc/alloy/config.alloy > /dev/null
```

## Security incident

1. **Isolate the VM** with its security group: remove the inbound rules for ports 80 and 443, and
   limit SSH to your IP address.
2. **Save evidence** before changing anything, and copy it off the VM:

   ```bash
   docker-compose logs > ~/incident-containers.log
   sudo journalctl > ~/incident-system.log
   ```

3. **Stop the services**: `docker-compose down`.
4. **Rotate every secret** in `.env.production`: database, storage, API tokens, `JWT_SECRET`,
   Cloudflare and Grafana. Also replace the service account key and the SSH key.
5. **Rebuild on a new VM** from a commit you trust, with
   [the setup guide](yandex-cloud-setup.md) and `deploy.sh`.

If a secret was committed to this public repository, treat it as compromised and rotate it, even if
the commit has been removed.

## Asking for help

Collect the state of the VM:

```bash
{
  docker-compose ps -a
  docker-compose logs --tail=200 frontend backend traefik
  docker exec getmentor-backend env | cut -d= -f1 | sort    # names only
  df -h; free -h; docker version
} > ~/debug-info.txt 2>&1
```

Logs can contain personal data and addresses. Read the file before sharing it, and don't attach it
to a public GitHub issue.
