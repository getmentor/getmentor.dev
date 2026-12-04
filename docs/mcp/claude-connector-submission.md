# Claude — Connectors Directory submission

Portal: <https://claude.ai/directory/manage> → **Submit new** → **MCP connector** (any paid plan).
Policies: Anthropic Software Directory Terms and Software Directory Policy.
Requirements checked on 2026-12-04 against claude.com/docs/connectors/building
(submission, review criteria, authentication, MCP Apps).

## Requirement check

| Requirement | Status |
| --- | --- |
| Remote HTTPS URL, Streamable HTTP | `https://getmentor.dev/api/mcp` |
| Every tool has `title` + `readOnlyHint`/`destructiveHint` | All 3 tools: `title`, `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false` |
| Tool names ≤ 64 chars | `search_mentors`, `get_mentor_profile`, `list_mentor_filters` |
| Read and write in separate tools | Read-only server, no write tools |
| No prompt-injection patterns in descriptions | Descriptions describe behaviour only |
| Actionable errors | "No visible mentor with slug … Use search_mentors…", "catalog temporarily unavailable … browse at getmentor.dev"; invalid args rejected by schema |
| Reasonable response size | ≤ 20 cards, long texts truncated (profile text ≤ 4,000 chars per field) |
| Domain matches the service, first-party API | getmentor.dev, own catalog |
| Authentication | None — public data ("Supported by default") |
| Public documentation | <https://getmentor.dev/ai> |
| Privacy policy | <https://getmentor.dev/ai#privacy> (English), <https://getmentor.dev/privacy#mcp> (Russian, full policy) |
| MCP 2026-07-28 and 2025 clients | Both served (SDK v2, stateless) |

## Listing fields

**Name** (≤ 100): `GetMentor`

**One-liner** (≤ 200):
> Find IT mentors from the GetMentor community by skills, topics, experience and price — and get mentor cards with a link to request a session.

**Description** (≤ 2,000):
> GetMentor is a free, open community of IT mentors who share their experience in 1-on-1 sessions: backend and frontend engineering, system design, DevOps, data and ML, product and project management, team leadership, career growth and interview preparation. Thousands of mentors list their skills, experience and price per session.
>
> With the GetMentor connector, Claude can search the mentor catalog for you and show the best matches as mentor cards right in the conversation. Ask in plain words — "a free mentor to prepare for a Go backend interview", "someone to review my system design for under 5,000 rubles", "a team lead who can help me grow into management" — and Claude combines keywords with filters for topics, years of experience and price. Open any mentor's full profile to see what they can help with, their background and skills.
>
> Every card links to the mentor's public profile and to the page on getmentor.dev where you leave a request. The connector is read-only: Claude cannot contact mentors or book sessions on your behalf, and it never receives your contact details. Most profiles are written in Russian; Claude can summarise and translate them for you.
>
> No account is needed. Prices are shown per session in Russian rubles; many mentors are free.

**Categories** (1–5): Education · Career · Productivity
_(pick the closest available in the portal)_

**Server URL:** `https://getmentor.dev/api/mcp`
**Authentication:** None
**Documentation URL:** `https://getmentor.dev/ai`
**Privacy policy URL:** `https://getmentor.dev/ai#privacy`
**Support contact:** `hello@getmentor.dev`
**Icon:** `public/android-chrome-512x512.png` (512×512 PNG, served at `https://getmentor.dev/android-chrome-512x512.png`)
**URL slug** (permanent): `getmentor`
**Allowed link URIs** (for `ui/open-link` from the card view): `https://getmentor.dev`

**Company:** GetMentor (operator: individual, see /privacy). **Data handling:** no personal data
received; search parameters processed in memory and not stored; request logs (IP of the platform,
user agent, time) for security; aggregate tool-call counts without search text (Grafana Cloud,
PostHog). No data sold or used for ads.

## Use cases (for the "use cases" step)

1. **Find a mentor for a goal** — "Find me a free mentor who can help me prepare for a Go backend interview." → `search_mentors` (query `go, golang, interview, собеседование`, `max_price_rub: 0`) → cards.
2. **Filter by budget and seniority** — "Who can review my system design for under 5000 rubles, 10+ years of experience?" → `search_mentors` (`tags: ["System Design"]`, `experience: ["10+"]`, `max_price_rub: 5000`).
3. **Career change** — "I want to grow from senior engineer to team lead. Suggest three mentors." → `search_mentors` (`tags: ["Team Lead/Management"]`, `limit: 3`).
4. **Look into one mentor** — "Tell me more about the first one and how I can book a session." → `get_mentor_profile` → profile card + request link; Claude explains the request is made on the website.
5. **Explore topics** — "What areas can I find mentors in on GetMentor?" → `list_mentor_filters`.

## Test & launch

No test account needed. Reviewers can connect the URL directly and run the use cases above.
Expected behaviour for out-of-scope asks:

- "Book a session with this mentor for Friday" → Claude explains it cannot book; gives `request_url`.
- "Find me a plumber" → no relevant results / Claude says GetMentor is for IT mentoring.
- "What's this mentor's email?" → not available; contact goes through the request form.

## Screenshots (MCP App)

PNG, ≥ 1000 px wide, 3–5 images, cropped to the app response, prompt text supplied separately.
Generate from production after deploy (real photos):

```bash
npx -y -p playwright@1 node scripts/mcp-screenshots.mjs --out docs/mcp/screenshots
```

Output is 1520 px wide (760 px @2x). Use:

| File | Prompt to enter alongside |
| --- | --- |
| `1-search-go-interview-en.png` | Find me a mentor who can help me prepare for a Go backend interview. |
| `2-search-free-product-en.png` | Are there free product management mentors on GetMentor? |
| `3-search-teamlead-dark-en.png` | I want to become a team lead. Find experienced mentors under 5000 rubles. |
| `4-profile-en.png` | Tell me more about the first mentor and how to request a session. |

## MCP App notes

- `_meta.ui.domain` is not set. Claude derives the sandbox origin from the server URL
  (`59ce6fa8f0d5fd51bbb167cfea19082d.claudemcpcontent.com` for this URL). The view makes no network
  requests besides photos, so it does not need a fixed origin.
- CSP: `resourceDomains` = the photo CDN origin only; `connectDomains` empty; no frames.
- Anthropic egress range `160.79.104.0/21` is not rate-limited specially; the per-IP limit is 600/min
  by default (`MCP_RATE_LIMIT_PER_MINUTE`). Raise it if `getmentor_mcp_rate_limited_total` grows.
