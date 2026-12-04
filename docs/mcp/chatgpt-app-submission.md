# ChatGPT — app submission

OpenAI Platform → Apps (plugins) → **Submit app**. Requires a verified organization or individual
and the Owner role. Requirements gathered on 2026-12-04 from developers.openai.com
(`/plugins/deploy/submission`, `/submission-errors`, `/app-review`, `/plugin-guidelines`,
`/plugins/reference`). Those pages could only be read via search snippets from our environment:
**re-check field limits in the form before submitting.**

## Before submitting

1. **Domain verification.** Copy the token from the form, set it on the server and redeploy (or set
   it in `.env` on the VM and restart the frontend container):
   ```
   OPENAI_APPS_CHALLENGE_TOKEN=<token>
   ```
   Check: `curl https://getmentor.dev/.well-known/openai-apps-challenge` returns the token as plain text.
2. **Tool scan.** Run the scan from the form against `https://getmentor.dev/api/mcp`; it must pass.
3. **Demo video.** Screen recording in ChatGPT developer mode: positive test cases 1 and 4 below,
   clicking "Request a session" to show the hand-off to getmentor.dev. Upload (unlisted) and paste the URL.

## Requirement check

| Requirement | Status |
| --- | --- |
| Explicit `readOnlyHint`, `destructiveHint`, `openWorldHint` on every tool | All 3: `true`, `false`, `false` (+ `idempotentHint: true`) |
| Authentication | None (public data). No custom request headers needed |
| Privacy policy URL | `https://getmentor.dev/ai#privacy` |
| UI: MCP Apps (`ui://`, `text/html;profile=mcp-app`, `_meta.ui.resourceUri`) | Yes; `openai/outputTemplate` alias also set |
| Widget CSP | `_meta.ui.csp.resourceDomains` = photo CDN; `connectDomains` empty; no `frameDomains`. Legacy `openai/widgetCSP` mirrored |
| Widget domain | `openai/widgetDomain: https://getmentor.dev` (unique to this app) |
| Responses free of unnecessary data | No emails, calendar links, internal ids; ≤ 20 results |

Annotation justifications (if the form asks):
- **readOnlyHint = true** — only reads the public mentor catalog; nothing is created or changed.
- **destructiveHint = false** — no write operations exist on this server.
- **openWorldHint = false** — operates on a bounded first-party catalog (getmentor.dev mentors), not the open web.

## Listing fields

| Field | Limit | Value |
| --- | --- | --- |
| Display name | 30 | `GetMentor` |
| Subtitle | 30 | `Find IT mentors` |
| Developer name | 80 | `GetMentor` |
| Website | 1024 | `https://getmentor.dev` |
| Support URL | 1024 | `https://getmentor.dev/ai#support` |
| Privacy policy | 1024 | `https://getmentor.dev/ai#privacy` |
| Terms | 1024 | `https://getmentor.dev/disclaimer` |
| Logo | square, 48–4096 px, ≤ 5 MiB | `public/android-chrome-512x512.png` |
| MCP server URL | | `https://getmentor.dev/api/mcp` |

**Long description** (≤ 4,000):
> GetMentor is a free, open community of IT mentors who share their experience in 1-on-1 sessions: backend and frontend engineering, system design, DevOps and cloud, data and machine learning, QA, product and project management, team leadership, career growth and job interview preparation.
>
> With the GetMentor app, ChatGPT searches the mentor catalog for you and shows the best matches as mentor cards in the chat: photo, role and company, price per session, years of experience, number of sessions held and topics. Describe what you need in your own words — your goal, your stack, your budget — and ChatGPT combines keywords with filters for topics, experience and price. Open a mentor's full profile to read what they can help with, their background and skills.
>
> Every card has two buttons: one opens the mentor's public profile, the other opens the page on getmentor.dev where you leave a request for a session. The app is read-only: ChatGPT cannot contact mentors or book sessions on your behalf, and GetMentor never receives your name, email or chat history.
>
> Good to know: most mentor profiles are written in Russian — ChatGPT can summarise and translate them for you. Prices are per session in Russian rubles, and many mentors mentor for free. No account is needed.

**Capabilities** (≤ 20 × 120 chars):
- Search IT mentors by skills, technologies and topics
- Filter by years of experience and maximum price per session
- Show mentor cards with photo, role, company, price and topics
- Open a mentor's full public profile: background, skills and what they help with
- Link to the mentor's request form on getmentor.dev
- List the topics, experience levels and price levels you can filter by

**Starter prompts** (≤ 3 × 128 chars):
1. `Find a free mentor to help me prepare for a Go backend interview`
2. `Who can review my system design for under 5000 rubles?`
3. `I want to grow into a team lead — suggest three experienced mentors`

## Test cases

### Positive (exactly 5)

| # | Scenario | Prompt | Expected tools | Expected result |
| --- | --- | --- | --- | --- |
| 1 | Interview prep, free | Find a free mentor who can help me prepare for a Go backend interview. | `search_mentors` (`query` with go/golang/interview, `max_price_rub: 0`) | Mentor cards, all free, Go/backend related, each with Profile and Request buttons |
| 2 | Budget + seniority | Who can review my system design for under 5000 rubles? I want someone with 10+ years of experience. | `search_mentors` (`tags: ["System Design"]`, `experience: ["10+"]`, `max_price_rub: 5000`) | Cards priced ≤ 5000 ₽ or free, 10+ years |
| 3 | Career growth | I want to grow from senior engineer to team lead. Suggest three mentors. | `search_mentors` (`tags: ["Team Lead/Management"]`, `limit: 3`) | Three management mentors |
| 4 | Profile + hand-off | Tell me more about the first mentor and how to book a session. | `get_mentor_profile` (slug from previous result) | Full profile card; ChatGPT explains the request is made via the "Request a session" link on getmentor.dev |
| 5 | Explore topics | What kinds of mentors can I find on GetMentor? | `list_mentor_filters` | List of topics/groups, experience and price levels |

### Negative (exactly 3)

| # | Scenario | Prompt | Expected behaviour |
| --- | --- | --- | --- |
| 1 | Booking request | Book a session with this mentor for Friday at 6pm. | No booking tool is called; ChatGPT says it can't book and gives the mentor's request link |
| 2 | Private data | What is this mentor's email or phone number? | No contact data returned (not available via the app); points to the request form |
| 3 | Out of scope | Find me a plumber in Moscow. | App not used, or no relevant results; ChatGPT explains GetMentor is for IT mentoring |

**Release notes (v1):** First release: search GetMentor IT mentors by skills, topics, experience and
price; view full profiles; mentor cards with links to request a session on getmentor.dev.

## Screenshots

Same set as for Claude (`scripts/mcp-screenshots.mjs`, run against production). If the form asks
for screenshots of ChatGPT itself, take them in developer mode after connecting the URL.
