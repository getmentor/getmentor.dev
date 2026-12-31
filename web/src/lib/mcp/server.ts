/**
 * The public GetMentor MCP server: search the mentor catalog and read public
 * profiles. Served at /api/mcp (see src/pages/api/mcp.ts).
 *
 * Read-only by design. The website has no accounts for mentees, so nothing
 * here writes: a session is requested on the website through the
 * `request_url` every mentor carries.
 */

import { McpServer } from '@modelcontextprotocol/server'
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/server'
import * as z from 'zod/v4'
import {
  DEFAULT_LIMIT,
  EXPERIENCE_LEVELS,
  MAX_LIMIT,
  TAG_TRANSLATIONS,
  TOPIC_GROUPS,
  TOPIC_GROUP_NAMES,
  TOPIC_TAGS,
  catalogUrl,
  getMentorProfile,
  photoOrigin,
  searchMentors,
  siteOrigin,
  summarizeCard,
} from './catalog'
import { WIDGET_MIME_TYPE, WIDGET_URI, widgetHtml } from './widget'
import { recordToolCall } from './telemetry'

export const SERVER_NAME = 'getmentor'
export const SERVER_VERSION = '2.0.0'
const MCP_APPS_EXTENSION = 'io.modelcontextprotocol/ui'

export const SERVER_INSTRUCTIONS = [
  'GetMentor (getmentor.dev) is a free, open community of IT mentors, mostly Russian-speaking,',
  'offering 1-on-1 sessions on engineering, management, career growth, data, design and more.',
  'Use search_mentors to find mentors by skills, topics, experience and price (in rubles), and',
  'get_mentor_profile for one mentor in detail. Profiles are mostly written in Russian, so when',
  'searching by keywords include Russian equivalents as well (e.g. "interview, собеседование").',
  'These tools are read-only: you cannot contact or book a mentor for the user. To request a',
  "session, give the user the mentor's request_url; the request form is on the GetMentor website.",
].join(' ')

/** Every tool only reads the public catalog. */
const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

const tagDescription = TOPIC_TAGS.map((t) =>
  TAG_TRANSLATIONS[t] ? `${t} (${TAG_TRANSLATIONS[t]})` : t
).join(', ')

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const searchInput = z.object({
  query: z
    .string()
    .max(200)
    .optional()
    .describe(
      'Skills or keywords, comma-separated, e.g. "golang, kubernetes, system design". Matched against ' +
        'name, job title, company, skills, topics and bio; mentors matching more terms rank first. ' +
        'Profiles are mostly in Russian, so add Russian keywords too (e.g. "собеседование").'
    ),
  tags: z
    .array(z.enum(TOPIC_TAGS as [string, ...string[]]))
    .max(5)
    .optional()
    .describe(`Only mentors having ALL of these topics. Values: ${tagDescription}.`),
  category: z
    .enum(TOPIC_GROUP_NAMES)
    .optional()
    .describe('Only mentors with at least one topic in this group. See list_mentor_filters.'),
  experience: z
    .array(z.enum(EXPERIENCE_LEVELS))
    .optional()
    .describe('Mentor years of experience: any of "2-5", "5-10", "10+".'),
  max_price_rub: z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .optional()
    .describe(
      'Only mentors whose price per session is at most this many Russian rubles. 0 means free mentors only. ' +
        'Free mentors are always included; "negotiable" ones only with include_negotiable.'
    ),
  include_negotiable: z
    .boolean()
    .optional()
    .describe('With max_price_rub: also include mentors whose price is negotiable. Default false.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .optional()
    .describe(`How many mentors to return (default ${DEFAULT_LIMIT}, max ${MAX_LIMIT}).`),
})

const mentorCard = z.object({
  slug: z.string(),
  name: z.string(),
  job: z.string(),
  workplace: z.string(),
  experience_years: z.string(),
  price: z.string().describe('Price as shown on the website (in Russian).'),
  price_type: z.enum(['free', 'fixed', 'negotiable']),
  price_rub: z.number().nullable().describe('Price per session in rubles; null when negotiable.'),
  tags: z.array(z.string()),
  skills: z.string(),
  sessions_count: z.number().describe('Sessions this mentor has held through GetMentor.'),
  is_new: z.boolean(),
  photo_url: z.string().nullable(),
  profile_url: z.string(),
  request_url: z.string().describe('Page on getmentor.dev where the user can request a session.'),
})

const searchOutput = z.object({
  mentors: z.array(mentorCard),
  total: z.number().describe('How many mentors match in total (more than returned when limited).'),
  catalog_url: z.string(),
})

const profileInput = z.object({
  slug: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9._-]+$/)
    .describe(
      'The mentor slug: `slug` from search_mentors, or the last part of a getmentor.dev/mentor/<slug> link.'
    ),
})

const profileOutput = z.object({
  mentor: mentorCard.extend({
    about: z.string().describe('About the mentor, plain text.'),
    help_with: z.string().describe('What the mentor can help with, plain text.'),
    sponsors: z.array(z.string()),
  }),
})

const filtersOutput = z.object({
  tags: z.array(z.object({ value: z.string(), english: z.string() })),
  categories: z.array(z.object({ name: z.string(), tags: z.array(z.string()) })),
  experience: z.array(z.string()),
  price_levels_rub: z.array(z.number()),
  notes: z.string(),
})

// ---------------------------------------------------------------------------
// UI metadata
// ---------------------------------------------------------------------------

function toolUiMeta(): Record<string, unknown> {
  return {
    ui: { resourceUri: WIDGET_URI },
    // Older MCP Apps hosts read the flat key; ChatGPT also reads its own alias.
    'ui/resourceUri': WIDGET_URI,
    'openai/outputTemplate': WIDGET_URI,
    'openai/widgetAccessible': false,
  }
}

function widgetResourceMeta(): Record<string, unknown> {
  const photos = photoOrigin()
  const resourceDomains = photos ? [photos] : []
  return {
    ui: {
      csp: { connectDomains: [], resourceDomains },
      prefersBorder: false,
    },
    'openai/widgetCSP': { connect_domains: [], resource_domains: resourceDomains },
    'openai/widgetDomain': siteOrigin(),
    'openai/widgetDescription':
      'Cards of GetMentor mentors with photo, role, price, experience and topics, ' +
      'with links to the profile and to the session request form on getmentor.dev.',
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function errorResult(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] }
}

const UNAVAILABLE =
  'The GetMentor catalog is temporarily unavailable. Please try again in a minute, or browse ' +
  `mentors directly at ${siteOrigin()}.`

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

/** A fresh server instance; the HTTP handler builds one per request (stateless). */
export function createGetMentorMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      title: 'GetMentor',
      version: SERVER_VERSION,
      description: 'Search the GetMentor community of IT mentors and read their public profiles.',
      websiteUrl: siteOrigin(),
      icons: [
        {
          src: `${siteOrigin()}/android-chrome-512x512.png`,
          mimeType: 'image/png',
          sizes: ['512x512'],
        },
        {
          src: `${siteOrigin()}/android-chrome-192x192.png`,
          mimeType: 'image/png',
          sizes: ['192x192'],
        },
      ],
    },
    {
      instructions: SERVER_INSTRUCTIONS,
      // Advertise MCP Apps (interactive mentor cards) to hosts that check for it.
      capabilities: { extensions: { [MCP_APPS_EXTENSION]: { mimeTypes: [WIDGET_MIME_TYPE] } } },
    }
  )

  server.registerTool(
    'search_mentors',
    {
      title: 'Search mentors',
      description:
        'Search the GetMentor catalog of IT mentors. Combine free-text keywords with structured filters; ' +
        'every filter is optional. Returns mentor cards with name, role, company, price per session (rubles), ' +
        'experience, topics, and links to the public profile and to the page where the user can request a session.',
      inputSchema: searchInput,
      outputSchema: searchOutput,
      annotations: { title: 'Search mentors', ...READ_ONLY },
      _meta: toolUiMeta(),
    },
    async (args) => {
      const started = Date.now()
      try {
        const result = await searchMentors(args)
        recordToolCall('search_mentors', 'ok', started, {
          results: result.mentors.length,
          total: result.total,
          has_query: Boolean(args.query?.trim()),
          filters: [
            args.tags?.length ? 'tags' : null,
            args.category ? 'category' : null,
            args.experience?.length ? 'experience' : null,
            args.max_price_rub !== undefined ? 'price' : null,
          ].filter((f): f is string => f !== null),
        })
        const lines = result.mentors.map((m, i) => `${i + 1}. ${summarizeCard(m)}`)
        const text = result.mentors.length
          ? `Found ${result.total} mentor(s); showing ${result.mentors.length}.\n${lines.join(
              '\n'
            )}\n` + `Browse all: ${result.catalog_url}`
          : 'No mentors match. Try fewer filters, broader keywords, or Russian keywords. ' +
            `Browse all: ${result.catalog_url}`
        return {
          content: [{ type: 'text', text }],
          structuredContent: { ...result },
        }
      } catch {
        recordToolCall('search_mentors', 'error', started)
        return errorResult(UNAVAILABLE)
      }
    }
  )

  server.registerTool(
    'get_mentor_profile',
    {
      title: 'Get mentor profile',
      description:
        "Get one GetMentor mentor's full public profile by slug: bio, what they help with, skills, price, " +
        'experience, and the link to request a session.',
      inputSchema: profileInput,
      outputSchema: profileOutput,
      annotations: { title: 'Get mentor profile', ...READ_ONLY },
      _meta: toolUiMeta(),
    },
    async ({ slug }) => {
      const started = Date.now()
      try {
        const mentor = await getMentorProfile(slug)
        if (!mentor) {
          recordToolCall('get_mentor_profile', 'not_found', started)
          return errorResult(
            `No visible mentor with slug "${slug}". Use search_mentors to find the right slug.`
          )
        }
        recordToolCall('get_mentor_profile', 'ok', started, { results: 1 })
        const text = [
          summarizeCard(mentor),
          mentor.help_with ? `Can help with:\n${mentor.help_with}` : '',
          mentor.about ? `About:\n${mentor.about}` : '',
          mentor.skills ? `Skills: ${mentor.skills}` : '',
        ]
          .filter(Boolean)
          .join('\n\n')
        return {
          content: [{ type: 'text', text }],
          structuredContent: { mentor: { ...mentor } },
        }
      } catch {
        recordToolCall('get_mentor_profile', 'error', started)
        return errorResult(UNAVAILABLE)
      }
    }
  )

  server.registerTool(
    'list_mentor_filters',
    {
      title: 'List mentor filters',
      description:
        'List the topic tags, topic groups, experience levels and price levels that search_mentors accepts.',
      outputSchema: filtersOutput,
      annotations: { title: 'List mentor filters', ...READ_ONLY },
    },
    async () => {
      recordToolCall('list_mentor_filters', 'ok', Date.now())
      const data = {
        tags: TOPIC_TAGS.map((t) => ({ value: t, english: TAG_TRANSLATIONS[t] ?? t })),
        categories: Object.entries(TOPIC_GROUPS).map(([name, tags]) => ({ name, tags: [...tags] })),
        experience: [...EXPERIENCE_LEVELS],
        price_levels_rub: [
          0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 12000, 15000,
        ],
        notes:
          'Prices are per session in Russian rubles; 0 is free. Some mentors set the price by agreement ' +
          `("negotiable"). Full catalog: ${catalogUrl()}`,
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(data) }],
        structuredContent: data,
      }
    }
  )

  server.registerResource(
    'Mentor cards',
    WIDGET_URI,
    {
      title: 'GetMentor mentor cards',
      description:
        'Interactive cards for mentors returned by search_mentors and get_mentor_profile.',
      mimeType: WIDGET_MIME_TYPE,
      _meta: widgetResourceMeta(),
    },
    async () => ({
      contents: [
        {
          uri: WIDGET_URI,
          mimeType: WIDGET_MIME_TYPE,
          text: widgetHtml(),
          _meta: widgetResourceMeta(),
        },
      ],
    })
  )

  return server
}
