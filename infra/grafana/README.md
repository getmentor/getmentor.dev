# GetMentor Grafana Dashboards

This directory contains Grafana dashboards and alert rules defined as code using [Grafonnet](https://grafana.github.io/grafonnet/index.html) (Jsonnet-based templating).

## Prerequisites

Install the required tools:

```bash
# macOS
brew install jsonnet jsonnet-bundler jq yq

# Or via Go
go install github.com/google/go-jsonnet/cmd/jsonnet@latest
go install github.com/jsonnet-bundler/jsonnet-bundler/cmd/jb@latest
```

Building the alerts also needs `jq` and `yq`. `make watch` needs `fswatch`.

## Quick Start

```bash
cd infra/grafana

# Install Grafonnet dependencies (one-time)
make install

# Build all dashboards and alerts
make build

# Output will be in dist/
ls dist/
```

## Project Structure

```
grafana/
├── Makefile              # Build commands
├── jsonnetfile.json      # Grafonnet dependencies
├── lib/                  # Shared libraries
│   ├── config.libsonnet  # Data sources, thresholds, colors
│   └── panels.libsonnet  # Reusable panel definitions
├── scripts/              # Alert conversion to Prometheus YAML
├── dashboards/           # Dashboard definitions
│   ├── overview.jsonnet              # Main overview dashboard
│   ├── frontend-deep-dive.jsonnet    # Next.js detailed metrics
│   ├── backend-deep-dive.jsonnet     # Go API detailed metrics
│   └── infrastructure-deep-dive.jsonnet  # Container metrics
├── alerts/               # Alert rule definitions
│   └── alerts.jsonnet    # All alert rules
└── dist/                 # Build output (gitignored)
    ├── overview.json
    ├── frontend-deep-dive.json
    ├── backend-deep-dive.json
    ├── infrastructure-deep-dive.json
    └── alerts/
        ├── alerts.json
        └── alerts-prometheus.yaml
```

## Dashboards

### Overview Dashboard (`getmentor-overview`)
**Purpose:** Daily monitoring, quick health check

- Key stats: request rates, error rates, latency (P99)
- Traffic & performance: request rates, latency percentiles, HTTP status codes
- Business metrics: page views, contact submissions, view-to-contact conversion
- Product metrics: profile views, registrations, reviews, searches
- Infrastructure: container CPU/memory
- Error logs: recent errors from all services

### Frontend Deep Dive (`getmentor-frontend-deep-dive`)
**Purpose:** Investigation when frontend issues occur

- Request performance: rate and latency by route, status codes, active requests
- Server-side rendering: duration by page, page views
- Business metrics: mentor profile views, searches
- Node.js runtime: event loop lag, heap memory, CPU
- Error analysis: error rates by route, error table, logs
- MCP server (`/api/mcp`): tool calls, duration, rate limiting

### Backend Deep Dive (`getmentor-backend-deep-dive`)
**Purpose:** Investigation when backend issues occur

- Request performance: rate and latency by route, status codes, active requests
- Cache performance: hit ratio, operations rate, cache size
- External storage: Yandex Object Storage operations and latency
- Authentication: login and token verification
- Business metrics: contact forms, profile updates, picture uploads, registrations, reviews
- Request management: status updates, declines, review checks
- Go runtime: goroutines, heap memory
- Error analysis: error rates, error table, logs

### Infrastructure Deep Dive (`getmentor-infra-deep-dive`)
**Purpose:** Resource monitoring and capacity planning

- Container overview: running containers, total CPU/memory, network rates, uptime
- CPU, memory, network and disk I/O by container

## Alerts

Alert rules are grouped by category:

| Group | Alerts |
|-------|--------|
| **Availability** | Frontend/Backend service down |
| **Performance** | High error rate (>5%), high latency (P99) |
| **Infrastructure** | High CPU (>90%), high memory (>1GB), high goroutines, event loop lag |
| **Dependencies** | Low cache hit ratio (<80%) |
| **Business** | High contact form or review submission failure rate (>50%) |

Alert severity levels:
- `critical`: Requires immediate attention
- `warning`: Should be investigated soon

## Configuration

Edit `lib/config.libsonnet` to customize:

```jsonnet
{
  // Data sources - update these to match your Grafana Cloud
  datasources: {
    prometheus: 'grafanacloud-<stack>-prom',
    loki: 'grafanacloud-<stack>-logs',
    tempo: 'grafanacloud-<stack>-traces',
    pyroscope: 'grafanacloud-<stack>-profiles',
  },

  // Thresholds for alerts and visualizations
  thresholds: {
    errorRate: { warning: 0.01, critical: 0.05 },
    latencyP99: { warning: 1, critical: 3 },
    // ...
  },
}
```

## Importing to Grafana

### Dashboards

1. Build the dashboards: `make build`
2. In Grafana, go to **Dashboards** → **Import**
3. Upload or paste the JSON from `dist/*.json`
4. Select the appropriate folder and import

### Alert Rules

1. Build the alerts: `make build`
2. In Grafana, go to **Alerting** → **Alert rules**
3. Use the Grafana API or Terraform to import, or manually create based on the JSON

Alternatively, use Grafana's provisioning:

```yaml
# /etc/grafana/provisioning/dashboards/getmentor.yaml
apiVersion: 1
providers:
  - name: GetMentor
    folder: GetMentor
    type: file
    options:
      path: /path/to/dist
```

## Development

```bash
# Watch for changes and rebuild
make watch

# Clean build artifacts
make clean
```

## Notification Channels

The alerts are configured to use:
- Email
- Telegram

Configure these in Grafana Cloud under **Alerting** → **Contact points**.

## Profiling Quick Links

Continuous profiling is Explore-first in phase one. Use Grafana Explore with the Pyroscope datasource:

- Profiles datasource: `grafanacloud-<stack>-profiles`
- Primary selector: `service_name="getmentor-api"`
- Helpful filters: `environment="production"` or `environment="staging"`

Recommended starting views:
- CPU flame graph for `getmentor-api`
- Allocation profile (`alloc_space`, `alloc_objects`) for memory pressure checks
- Mutex/block profiles during latency spikes
