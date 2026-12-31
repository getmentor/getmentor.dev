# GetMentor API

Go (Gin) backend of [getmentor.dev](https://getmentor.dev). It owns all data access: PostgreSQL, profile images in Yandex Object Storage, authentication, analytics events and notification triggers. The Next.js site in [`../web`](../web/README.md) is its main client; in production the API is not exposed publicly.

## Setup

You need Go 1.24+ (the Docker image builds with 1.25) and PostgreSQL. The easiest database is the one from the local Docker stack (`infra/dev.sh up-d`, port 5434).

```bash
cp .env.example .env
make migrate    # apply database migrations
make run        # http://localhost:8081
curl http://localhost:8081/api/healthcheck
```

`.env.example` has production-like values. For local work change:

- `DATABASE_URL`
- `APP_ENV=development` and `GIN_MODE=debug`: readable logs on stdout only, `localhost:3000` allowed by CORS
- `O11Y_EXPORTER_ENDPOINT=` (empty): turns tracing off
- `JWT_SECRET`: at least 32 characters, needed for logins

The server does not start without `DATABASE_URL`, `INTERNAL_MENTORS_API`, `MENTORS_API_LIST_AUTH_TOKEN` and `RECAPTCHA_V2_SECRET_KEY`. All settings and defaults are in [`config/config.go`](config/config.go). TLS for the database is on when `DATABASE_URL` has `sslmode=require`, `verify-ca` or `verify-full`, and uses `certs/yandex-ca.crt`.

## Commands

```bash
make build          # bin/getmentor-api and bin/migrate
make test           # all tests (test-race, test-coverage)
make lint           # golangci-lint
make ci             # format, vet, lint, race tests, gosec
make docker-build   # image getmentor-api:latest
make docker-run     # run it on :8081 with .env
make help           # everything else
```

## Structure

```
cmd/api/        Entry point: wiring and routes
cmd/migrate/    Migration binary
config/         Configuration from the environment
internal/       handlers, services, repository, cache, middleware, models
pkg/            db, yandex (object storage), jwt, trigger, analytics, logger, metrics, tracing, ...
migrations/     SQL migrations, see MIGRATIONS.md
test/           Tests, mirroring the package layout
```

The Go module path is still `github.com/getmentor/getmentor-api`.

## Endpoints

Routes and their rate limits are registered in [`cmd/api/main.go`](cmd/api/main.go).

| Route | Access |
| --- | --- |
| `GET /api/healthcheck`, `GET /api/metrics` | none |
| `GET /api/v1/mentors`, `GET /api/v1/mentor/:id` | `mentors_api_auth_token` header |
| `POST /api/v1/internal/mentors` | `x-internal-mentors-api-auth-token` header |
| `POST /api/v1/contact-mentor`, `POST /api/v1/register-mentor` | reCAPTCHA |
| `GET /api/v1/reviews/:requestId/check`, `POST /api/v1/reviews/:requestId` | request id; reCAPTCHA to submit |
| `POST /api/v1/logs` | none (frontend logs) |
| `/api/v1/auth/{mentor,admin,mentee}/`: `request-login`, `verify`, `logout`, `session` | login flow |
| `/api/v1/mentor/`: `profile`, `profile/picture`, `profile/delete`, `requests`, `requests/:id`, `requests/:id/{status,decline}` | `mentor_session` cookie |
| `/api/v1/admin/`: `mentors`, `mentors/:id`, `mentors/:id/{approve,decline,status,delete,restore,picture}`, `requests`, `requests/:id`, `requests/:id/status` | `admin_session` cookie |
| `/api/v1/mentee/`: `requests`, `reviews` | `mentee_session` cookie |

`POST /api/v1/internal/mentors` takes `id`, `slug`, `rec` and `force_reset_cache` as query parameters, and `only_visible`, `show_hidden` and `drop_long_fields` in the body.

Login is by one-time link. Links expire after `LOGIN_TOKEN_TTL_MINUTES` (default 15). Sessions are JWTs in HttpOnly cookies.

Emails and Telegram messages are not sent from here: the API calls the configured `*_TRIGGER_URL` functions. An empty URL disables that notification.

## Caching

- **Mentors**: in memory, loaded at startup, refreshed in the background every `MENTOR_CACHE_TTL` seconds (default 600). `force_reset_cache=true` starts a refresh and returns at once. `DISABLE_MENTORS_CACHE=true` reads the database on every request.
- **Tags**: in memory, 24 hours, loaded at startup.

Each instance has its own cache.

## Observability

- **Metrics**: Prometheus format at `/api/metrics` (HTTP, database, cache, object storage, business and runtime metrics).
- **Logs**: JSON on stdout. With `APP_ENV=production` also `app.log` and `error.log` in `LOG_DIR`, rotated at 100 MB and kept for 7 days.
- **Traces and profiles**: OpenTelemetry to `O11Y_EXPORTER_ENDPOINT`; optional Pyroscope profiling with `O11Y_PROFILING_ENABLED`.
- **Errors**: 5xx errors go to PostHog when it is configured.

Grafana Alloy collects all of this in its own container, see [`../infra`](../infra/README.md).

HTTP errors are logged by the observability middleware: 5xx as `error`; 401, 403 and 404 as `info`; other 4xx as `warn`. Error entries include the reason, route parameters and query parameters, without sensitive ones such as `token`, `secret` or `key`. Handlers must use `respondError` / `respondErrorWithDetails` so that the reason reaches the log.

## More

- [MIGRATIONS.md](MIGRATIONS.md): database migrations
- [AGENTS.md](AGENTS.md): conventions, auth realms and pitfalls
- [Deployment](../infra/DEPLOYMENT.md)
