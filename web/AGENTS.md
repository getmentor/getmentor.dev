# Web Guidelines

TypeScript Next.js 16 (pages router) frontend of GetMentor. All data operations go through the Go API in `../api`; the frontend never talks to the database or object storage itself. Repository-wide rules are in [../AGENTS.md](../AGENTS.md). Run all commands from `web/`; paths below are relative to it.

## Commands

```bash
yarn dev                    # Development server on http://localhost:3000
yarn build                  # Production build
yarn start                  # Production server with memory limit (512MB)
yarn lint                   # ESLint on src/
yarn test                   # Jest (--watch, --coverage)
npx tsc --noEmit            # TypeScript type check
npx prettier --write <file> # Format files with Prettier
./docker-build-test.sh      # Build Docker image with .env variables
docker run -p 3000:3000 --env-file .env getmentor:multi-stage-test
```

Before committing, run `yarn lint`, `npx tsc --noEmit`, `yarn test` and `yarn build`.

Node 22.x is required (`engines` in `package.json`); the Dockerfile pins the exact version.

## Git flow

For every new feature, create a separate Git branch. You may commit and push to that branch but never merge to main without explicit permission.

## TypeScript conventions

- `.ts` for code without JSX (utils, types, API routes, hooks), `.tsx` for code with JSX.
- Always use path aliases instead of relative imports, and `import type` for type-only imports:
  ```typescript
  import { getAllMentors } from '@/server/mentors-data'
  import { MentorsList, useMentors } from '@/components'
  import type { MentorBase, MentorListItem } from '@/types'
  ```
- Strict mode is on: explicit types for function parameters, handle null/undefined, avoid `any` (use `unknown` if the type is truly unknown).
- Prettier and ESLint define the formatting; lint-staged is configured to run both on `*.ts` and `*.tsx`.
- Components use PascalCase filenames (`NavHeader.tsx`) and a `<Name>Props` interface; hooks are named `useX`.

### Core types (`src/types/`)

- `MentorBase`: core mentor data structure
- `MentorWithSecureFields`: mentor with `calendarUrl`
- `MentorListItem`: mentor for list views (optional long fields)
- `CalendarType`: `'calendly' | 'koalendar' | 'calendlab' | 'url' | 'none'`
- `ExperienceLevel`: `'2-5' | '5-10' | '10+'`

## Structure

```
src/
├── types/          # Domain, API, config and env types (barrel: index.ts)
├── components/     # ui/, forms/, layout/, mentors/, mentee/, mentor-admin/,
│                   # admin-moderation/, calendar/, hooks/ (barrel: index.ts)
├── lib/            # Go API client, logger, metrics, tracing, analytics, mcp/
├── config/         # Filters, SEO, constants
├── server/         # Server-side data access (mentors-data.ts)
├── pages/          # Next.js pages; api/ holds API routes
├── styles/         # Global styles (Tailwind: tailwind.config.js)
├── instrumentation.ts  # Server-side observability startup
└── __tests__/      # Tests; some also sit in components/hooks/ and lib/
```

## Environment variables

`.env.example` and `src/types/env.d.ts` describe them. The main ones:

- `NEXT_PUBLIC_GO_API_URL`: Go API URL (default `http://localhost:8081`)
- `GO_API_INTERNAL_TOKEN`: internal API token, equal to the API's `INTERNAL_MENTORS_API`
- `NEXT_PUBLIC_CDN_ENDPOINT`, or `NEXT_PUBLIC_YANDEX_STORAGE_ENDPOINT` + `NEXT_PUBLIC_YANDEX_STORAGE_BUCKET`: host for mentor images. `NEXT_PUBLIC_AZURE_STORAGE_DOMAIN` is only a legacy fallback.
- `NEXT_PUBLIC_RECAPTCHA_V2_SITE_KEY`: reCAPTCHA site key
- `METRICS_AUTH_TOKEN`: token for `/api/metrics`
- `LOG_LEVEL`: debug/info/warn/error (default info)

`NEXT_PUBLIC_*` values are inlined at build time. A new one also needs an `ARG`/`ENV` pair in `Dockerfile` and a build argument in `../infra/deploy.sh` (and in `../.github/workflows/deploy.yml` if you deploy the frontend from there).

## Architecture

```
Browser → Next.js pages / API routes → Go API → PostgreSQL / object storage / notifications
```

### API routes (`src/pages/api/`)

Proxies to the Go API:

- `/api/contact-mentor`, `/api/register-mentor`: public forms
- `/api/reviews/check`, `/api/reviews/submit`: review page behind emailed links
- `/api/mentor/*`: mentor area (`auth/*`, `profile`, `requests`)
- `/api/admin/*`: moderation area (`auth/*`, `mentors`, `requests`)
- `/api/mentee/*`: mentee dashboard: magic-link login (`auth/request-login`, `auth/verify`, `auth/logout`, `auth/session`), `requests` (GET) and `reviews` (POST). Separate `mentee_session` cookie realm

Not proxies:

- `/api/healthcheck`: health check
- `/api/metrics`: Prometheus metrics (bearer token)
- `/api/mcp`: public read-only MCP server (Streamable HTTP, no auth) for AI assistants; code in `src/lib/mcp/`, docs in [docs/mcp/](docs/mcp/README.md). It reads the mentor list via the Go API client and serves MCP itself

## Common patterns

### Server-side data

```typescript
import { getAllMentors, getOneMentorBySlug } from '@/server/mentors-data'
import type { GetServerSideProps } from 'next'

export const getServerSideProps: GetServerSideProps = async ({ params }) => {
  const mentors = await getAllMentors({ onlyVisible: true })
  const mentor = await getOneMentorBySlug(params?.slug as string, { showHiddenFields: true })
  return { props: { mentors, mentor } }
}
```

For other calls use `getGoApiClient()` from `@/lib/go-api-client`.

### API route with observability

```typescript
import type { NextApiRequest, NextApiResponse } from 'next'
import { withObservability } from '@/lib/with-observability'

async function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  // handler logic
}

export default withObservability(handler)
```

## Testing

- Jest with `jsdom`. Name tests `*.test.ts` / `*.test.tsx` and put them in the existing `__tests__` structure.
- Use `@testing-library/react` for components and `node-mocks-http` for API routes.
- Mock external dependencies (Go API client, reCAPTCHA, etc.).
- Wrap state updates in `act()` for async operations.
- CI runs ESLint, the type check and Jest, then a production build.

## Privacy in the UI (session replay)

PostHog session replay (posthog-js 1.359) records DOM text and attributes. Its defaults: inputs are masked, text inside `ph-mask` is masked, elements with `ph-no-capture` are not recorded.
- Wrap free text people wrote (request text, decline comments, reviews) and echoed emails in an element with class `ph-mask`.
- Never put a request id (or other capability) in `id`, `htmlFor`, `data-*`, URLs or analytics properties. Use `useId()` for form element ids. Request ids authorize legacy review links (`/reviews/new?request_id=`).
- Never log emails or names in API routes; log status codes and contexts only.
- Analytics identity: `mentor:<id>` / `mentee:<id>` (row ids, never emails); call `analytics.reset()` on logout.
- Magic-link tokens never reach a rendered page: PostHog and Faro record `location.href` at module load. Each login callback (`/mentor`, `/admin`, `/mentee` `.../auth/callback`) uses `loginCallbackServerSideProps` from `src/lib/login-token-handoff.ts` to move `?token=` into an HttpOnly cookie scoped to its verify route and redirect without it; the verify route reads the token only from that cookie. Use the same helper for any new magic-link flow.

## Misc

DO NOT CREATE .md files with summaries of your job runs.
