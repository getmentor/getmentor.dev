/**
 * Mentor catalog for the public MCP server (/api/mcp).
 *
 * Everything here is read-only and limited to what the public website already
 * shows to anonymous visitors: visible mentors only, no calendar links, no
 * internal ids. Requests to a mentor are never made through MCP: every card
 * carries a link to the mentor's contact page on the website instead.
 */

import sanitizeHtml from 'sanitize-html'
import filters from '@/config/filters'
import { getAllMentors } from '@/server/mentors-data'
import { imageLoader, updatedAtToVersion } from '@/lib/azure-image-loader'
import type { MentorListItem } from '@/types'

/** How long the in-process copy of the catalog is served before it is refetched. */
const CACHE_TTL_MS = 5 * 60 * 1000

export const DEFAULT_LIMIT = 6
export const MAX_LIMIT = 20

/** Short text sizes keep tool results small enough for a model's context. */
const CARD_SKILLS_MAX = 300
const PROFILE_TEXT_MAX = 4000

export const EXPERIENCE_LEVELS = ['2-5', '5-10', '10+'] as const
export type ExperienceFilter = (typeof EXPERIENCE_LEVELS)[number]

/** Topic tags as the website uses them; the Russian ones get an English gloss for models. */
export const TOPIC_TAGS: readonly string[] = filters.tags
export const TAG_TRANSLATIONS: Readonly<Record<string, string>> = {
  Аналитика: 'Analytics',
  Сети: 'Networking',
  Безопасность: 'Security',
  Карьера: 'Career',
  Собеседования: 'Job interviews',
  Другое: 'Other',
}

export const TOPIC_GROUPS: Readonly<Record<string, readonly string[]>> = {
  Development: filters.byTags.development,
  Management: filters.byTags.management,
  'Infrastructure & Ops': filters.byTags.ops,
  'Career & HR': filters.byTags.hr,
  Marketing: filters.byTags.marketing,
  'Data, Design & Other': filters.byTags.rest,
}
export const TOPIC_GROUP_NAMES = Object.keys(TOPIC_GROUPS) as [string, ...string[]]

export type PriceType = 'free' | 'fixed' | 'negotiable'

/** A mentor as the MCP tools return it in search results. */
export interface McpMentorCard {
  slug: string
  name: string
  job: string
  workplace: string
  experience_years: string
  price: string
  price_type: PriceType
  price_rub: number | null
  tags: string[]
  skills: string
  sessions_count: number
  is_new: boolean
  photo_url: string | null
  profile_url: string
  request_url: string
}

/** A mentor's full public profile. */
export interface McpMentorProfile extends McpMentorCard {
  about: string
  help_with: string
  sponsors: string[]
}

export interface SearchParams {
  query?: string
  tags?: string[]
  category?: string
  experience?: ExperienceFilter[]
  max_price_rub?: number
  include_negotiable?: boolean
  limit?: number
}

export interface SearchResult {
  mentors: McpMentorCard[]
  total: number
  catalog_url: string
}

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

/** Public origin of the website, e.g. https://getmentor.dev */
export function siteOrigin(): string {
  const raw = (process.env.DOMAIN || 'getmentor.dev').trim().replace(/\/+$/, '')
  return /^https?:\/\//.test(raw) ? raw : `https://${raw}`
}

/** UTM tags so visits from AI assistants can be told apart in analytics. */
const UTM = 'utm_source=ai_assistant&utm_medium=mcp'

export function profileUrl(slug: string): string {
  return `${siteOrigin()}/mentor/${encodeURIComponent(slug)}?${UTM}`
}

export function requestUrl(slug: string): string {
  return `${siteOrigin()}/mentor/${encodeURIComponent(slug)}/contact?${UTM}`
}

export function catalogUrl(): string {
  return `${siteOrigin()}/?${UTM}`
}

// ---------------------------------------------------------------------------
// Catalog cache
// ---------------------------------------------------------------------------

interface CatalogEntry {
  mentor: MentorListItem
  /** Lower-cased text the free-text search matches against, by weight. */
  primary: string
  secondary: string
}

let cache: { entries: CatalogEntry[]; fetchedAt: number } | null = null
let inflight: Promise<CatalogEntry[]> | null = null

function normalize(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е')
}

function buildEntry(mentor: MentorListItem): CatalogEntry {
  return {
    mentor,
    primary: normalize(
      [mentor.name, mentor.job, mentor.workplace, mentor.competencies, ...mentor.tags].join(' \n ')
    ),
    secondary: normalize(
      [htmlToText(mentor.about || ''), htmlToText(mentor.description || '')].join(' \n ')
    ),
  }
}

async function loadCatalog(): Promise<CatalogEntry[]> {
  const mentors = await getAllMentors({ onlyVisible: true })
  const entries = mentors
    .filter((m) => m.isVisible !== false && Boolean(m.slug))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map(buildEntry)
  cache = { entries, fetchedAt: Date.now() }
  return entries
}

/**
 * The visible mentors, cached in-process. A stale copy is served while a
 * refresh runs, and kept if the refresh fails, so a Go API hiccup does not
 * break assistants mid-conversation.
 */
async function getCatalog(): Promise<CatalogEntry[]> {
  const fresh = cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS
  if (cache && fresh) return cache.entries

  if (!inflight) {
    inflight = loadCatalog().finally(() => {
      inflight = null
    })
  }

  if (cache) {
    // Stale: refresh in the background, answer from what we have.
    inflight.catch(() => undefined)
    return cache.entries
  }
  return inflight
}

/** Test hook: forget the cached catalog. */
export function resetCatalogCache(): void {
  cache = null
  inflight = null
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&nbsp;': ' ',
}

/** Plain text from the mentor-written HTML of a profile. */
export function htmlToText(html: string): string {
  if (!html) return ''
  const withBreaks = html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '• ')
  const text = sanitizeHtml(withBreaks, { allowedTags: [], allowedAttributes: {} })
  return text
    .replace(/&(amp|lt|gt|quot|nbsp|#39|#x27);/g, (m) => ENTITIES[m] ?? m)
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, max - 1).trimEnd() + '…'
}

export function parsePrice(price: string): { type: PriceType; rub: number | null } {
  if (price === 'Бесплатно') return { type: 'free', rub: 0 }
  const match = /^(\d[\d\s]*)\s*руб/.exec(price)
  if (match) return { type: 'fixed', rub: Number(match[1].replace(/\s/g, '')) }
  return { type: 'negotiable', rub: null }
}

function photoUrl(mentor: MentorListItem): string | null {
  try {
    return imageLoader({
      src: mentor.slug,
      quality: 'large',
      version: updatedAtToVersion(mentor.updatedAt),
    })
  } catch {
    return null
  }
}

export function toCard(mentor: MentorListItem): McpMentorCard {
  const { type, rub } = parsePrice(mentor.price)
  return {
    slug: mentor.slug,
    name: mentor.name,
    job: mentor.job,
    workplace: mentor.workplace,
    experience_years: mentor.experience,
    price: mentor.price,
    price_type: type,
    price_rub: rub,
    tags: [...mentor.tags],
    skills: truncate(mentor.competencies || '', CARD_SKILLS_MAX),
    sessions_count: mentor.menteeCount ?? 0,
    is_new: Boolean(mentor.isNew),
    photo_url: photoUrl(mentor),
    profile_url: profileUrl(mentor.slug),
    request_url: requestUrl(mentor.slug),
  }
}

export function toProfile(mentor: MentorListItem): McpMentorProfile {
  return {
    ...toCard(mentor),
    skills: mentor.competencies || '',
    about: truncate(htmlToText(mentor.about || ''), PROFILE_TEXT_MAX),
    help_with: truncate(htmlToText(mentor.description || ''), PROFILE_TEXT_MAX),
    // The Go API serves `sponsors` as a "a|b" / "none" string, whatever the
    // type says; the sponsor tags are the reliable source.
    sponsors: mentor.tags.filter((t) => filters.sponsors.includes(t)),
  }
}

/** One-line summary of a card, used in the text content of tool results. */
export function summarizeCard(card: McpMentorCard): string {
  const where = [card.job, card.workplace].filter(Boolean).join(' @ ')
  const price =
    card.price_type === 'free'
      ? 'free'
      : card.price_type === 'fixed'
      ? `${card.price_rub} RUB/session`
      : 'price negotiable'
  return (
    `${card.name} — ${where}; ${card.experience_years} yrs; ${price}; ` +
    `${card.sessions_count} sessions; topics: ${card.tags.join(', ')}. ` +
    `Profile: ${card.profile_url} | Request a session: ${card.request_url}`
  )
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** Splits a query into terms: commas first; whitespace when no comma was used. */
export function queryTerms(query: string): string[] {
  const normalized = normalize(query).trim()
  if (!normalized) return []
  const parts = normalized.includes(',') ? normalized.split(',') : normalized.split(/\s+/)
  const terms = parts.map((t) => t.trim()).filter((t) => t.length >= 2)
  return Array.from(new Set(terms)).slice(0, 20)
}

const SHORT_TERM_MAX = 3
const matcherCache = new Map<string, RegExp>()

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Word-aware matching. Short terms ("go", "qa", "ml") must be a whole word, so
 * "go" does not match "google"; longer terms must start a word, so
 * "собеседован" still finds "собеседование". Letters and digits form words;
 * "+" and "#" count too, so "c" never matches inside "c++" or "c#".
 */
function termMatcher(term: string): RegExp {
  let re = matcherCache.get(term)
  if (!re) {
    const word = '[\\p{L}\\p{N}+#]'
    const tail = term.length <= SHORT_TERM_MAX ? `(?!${word})` : ''
    re = new RegExp(`(?<!${word})${escapeRegExp(term)}${tail}`, 'u')
    if (matcherCache.size > 1000) matcherCache.clear()
    matcherCache.set(term, re)
  }
  return re
}

function scoreEntry(entry: CatalogEntry, terms: string[]): number {
  let score = 0
  for (const term of terms) {
    const re = termMatcher(term)
    if (re.test(entry.primary)) {
      score += 3
    } else if (re.test(entry.secondary)) {
      score += 1
    } else if (term.includes(' ')) {
      // A multi-word term ("machine learning"): partial credit when all its words appear.
      const words = term.split(/\s+/).filter((w) => w.length >= 2)
      const all = words.every((w) => {
        const wr = termMatcher(w)
        return wr.test(entry.primary) || wr.test(entry.secondary)
      })
      if (words.length && all) score += 1
    }
  }
  return score
}

function priceAllowed(
  price: string,
  maxRub: number | undefined,
  includeNegotiable: boolean
): boolean {
  if (maxRub === undefined) return true
  const { type, rub } = parsePrice(price)
  if (type === 'negotiable') return includeNegotiable
  return rub !== null && rub <= maxRub
}

export async function searchMentors(params: SearchParams): Promise<SearchResult> {
  const catalog = await getCatalog()
  const terms = queryTerms(params.query || '')
  const limit = Math.min(Math.max(params.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT)
  const tags = params.tags ?? []
  const groupTags = params.category ? TOPIC_GROUPS[params.category] ?? [] : []
  const experience = params.experience ?? []

  const matches: { entry: CatalogEntry; score: number; order: number }[] = []
  catalog.forEach((entry, order) => {
    const m = entry.mentor
    if (tags.length && !tags.every((t) => m.tags.includes(t))) return
    if (groupTags.length && !groupTags.some((t) => m.tags.includes(t))) return
    if (experience.length && !experience.includes(m.experience as ExperienceFilter)) return
    if (!priceAllowed(m.price, params.max_price_rub, Boolean(params.include_negotiable))) return

    const score = terms.length ? scoreEntry(entry, terms) : 0
    if (terms.length && score === 0) return
    matches.push({ entry, score, order })
  })

  // Best match first; ties keep the website's own ordering.
  matches.sort((a, b) => b.score - a.score || a.order - b.order)

  return {
    mentors: matches.slice(0, limit).map((m) => toCard(m.entry.mentor)),
    total: matches.length,
    catalog_url: catalogUrl(),
  }
}

export async function getMentorProfile(slug: string): Promise<McpMentorProfile | null> {
  const catalog = await getCatalog()
  const wanted = slug.trim().toLowerCase()
  const entry = catalog.find((e) => e.mentor.slug.toLowerCase() === wanted)
  return entry ? toProfile(entry.mentor) : null
}

/** Domain the mentor photos are served from, for the widget's CSP. */
export function photoOrigin(): string | null {
  try {
    return new URL(imageLoader({ src: 'x' })).origin
  } catch {
    return null
  }
}
