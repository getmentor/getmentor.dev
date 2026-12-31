# Yandex Cloud Setup

How to create the production environment from scratch: registry, service account, VM and DNS. Once
it's done, everything else happens through [DEPLOYMENT.md](../DEPLOYMENT.md).

You need a Yandex Cloud account with billing enabled, a domain whose DNS is managed by Cloudflare,
and a PostgreSQL database. Production uses Yandex Managed PostgreSQL.

Values in `<angle brackets>` are placeholders. This repository is public, so don't commit the real
ones.

## 1. Container Registry

1. In the [Yandex Cloud console](https://console.cloud.yandex.com/), open your folder and go to
   **Container Registry**.
2. Create a registry, for example `getmentor-registry`.
3. Save its ID as `YANDEX_REGISTRY_ID`.

Images are stored as `cr.yandex/<registry-id>/getmentor-frontend:<tag>` and
`cr.yandex/<registry-id>/getmentor-backend:<tag>`.

## 2. Service account

The deploy scripts use one service account key, both to push images from your machine and to pull
them on the VM.

1. Go to **IAM** → **Service accounts** and create an account, for example `getmentor-deploy`.
2. Give it the roles `container-registry.images.pusher` and `container-registry.images.puller`.
3. On the **Service account keys** tab, choose **Create new key** → **Create authorized key**, and
   download the JSON file.
4. Store it outside the repository and set `YANDEX_SA_KEY_FILE` to its path.

Database backups need a separate account without storage roles. The steps are in
[.env.example](../.env.example), under "DATABASE BACKUPS".

## 3. Virtual machine

Create an SSH key if you don't have one:

```bash
ssh-keygen -t ed25519 -f <path-to-ssh-key>
```

Go to **Compute Cloud** → **Create VM**:

| Setting | Value |
|---------|-------|
| Image | Container Optimized Image, or Ubuntu 22.04 LTS |
| vCPU and RAM | 4 vCPU and 8 GB recommended. 2 vCPU and 4 GB is enough for testing |
| Disk | SSD, at least 20 GB |
| Public IP | Assigned, preferably static |
| Login | `ubuntu`, or another name. This is `VM_SSH_USER` |
| SSH key | Contents of `<path-to-ssh-key>.pub` |
| Serial port access | Useful for troubleshooting |

Save the public IP as `VM_SSH_HOST`.

## 4. Security group

Under **VPC** → **Security groups**, create a group with these rules and attach it to the VM:

| Direction | Protocol | Port | Source or destination |
|-----------|----------|------|-----------------------|
| Inbound | TCP | 22 | Your IP address if possible, otherwise `0.0.0.0/0` |
| Inbound | TCP | 80 | `0.0.0.0/0` |
| Inbound | TCP | 443 | `0.0.0.0/0` |
| Outbound | Any | All | `0.0.0.0/0` |

If you use GitHub Actions to deploy, port 22 must also accept connections from its runners.

Rely on the security group rather than UFW on the VM: ports published by Docker bypass UFW rules.

## 5. DNS

In Cloudflare, add records that point to the VM:

| Type | Name | Value |
|------|------|-------|
| A | `@` | `<vm-public-ip>` |
| CNAME | `www` | `<domain>` |
| CNAME | `ru` | `<domain>` |

Check them with `dig <domain>`.

Traefik proves domain ownership to Let's Encrypt with a DNS record, so it needs access to the zone.
Create an API token in Cloudflare from the "Edit zone DNS" template, limited to your domain, and
save it as `CLOUDFLARE_DNS_API_TOKEN`.

## 6. Prepare the VM

```bash
ssh -i <path-to-ssh-key> <user>@<vm-public-ip>
```

1. Check that Docker and the `docker-compose` command are there:

   ```bash
   docker --version
   docker-compose --version    # must be v2 or later
   ```

   If Docker is missing, install it and log in again so that the group change applies:

   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker "$USER"
   ```

   This installs Compose as `docker compose`, but the scripts call `docker-compose`. If that command
   is missing, install the
   [standalone version](https://docs.docker.com/compose/install/standalone/).

2. Create the deploy directory, owned by the deploy user:

   ```bash
   sudo mkdir -p /opt/getmentor-infra
   sudo chown "$USER:$USER" /opt/getmentor-infra
   ```

That's all: there's no repository to clone and no `.env` to create. `deploy.sh` uploads everything,
including the registry login.

## 7. Deploy

On your machine, create `infra/.env.production` with the values you saved, and run the first deploy.
It must be a full one, because a new VM has no current version to keep:

```bash
cd infra
./deploy.sh
```

See [DEPLOYMENT.md](../DEPLOYMENT.md#setup) for details.

## 8. Check the result

On the VM:

```bash
cd /opt/getmentor-infra
docker-compose ps
docker exec getmentor-frontend curl -fs http://localhost:3000/api/healthcheck
docker exec getmentor-backend curl -fs http://localhost:8081/api/healthcheck
```

The application ports aren't published on the VM, so the checks run inside the containers.
`getmentor-migrate` runs once and exits, so it isn't in the list of running containers.

From your machine:

```bash
curl https://<domain>/api/healthcheck
```

The certificate can take a couple of minutes on the first start. If it doesn't appear, see
[TLS certificates](troubleshooting.md#tls-certificates).

## 9. After the first deploy

- **Telemetry**: in Grafana Cloud, check that metrics arrive with
  `up{service_name="getmentor-api"}`. Then import the [dashboards and alerts](../grafana/README.md).
- **Backups**: check that the first one succeeded with `docker logs getmentor-backup`. See
  [Database backups](../README.md#database-backups).
- **Database observability** (optional): the PostgreSQL setup is described in
  [.env.production.example](../.env.production.example), next to `POSTGRES_OBS_DSN`.
- **Container logs**: Docker doesn't limit their size by default. Create
  `/etc/logrotate.d/docker-containers`:

  ```
  /var/lib/docker/containers/*/*.log {
    rotate 7
    daily
    compress
    missingok
    delaycompress
    copytruncate
  }
  ```

- **SSH**: allow key authentication only, and disable root login.
- **System updates**: run `sudo apt update && sudo apt upgrade` regularly.

Containers restart on their own after a crash or a reboot.
