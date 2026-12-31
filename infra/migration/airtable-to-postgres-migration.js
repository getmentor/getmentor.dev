#!/usr/bin/env node

/**
 * Airtable to PostgreSQL Migration Script
 *
 * This script migrates data from Airtable to PostgreSQL, matching the schema
 * defined in ../../api/migrations/000001_initial_schema.up.sql
 *
 * Features:
 * - Fetches all data from Airtable and caches it locally
 * - Validates data before insertion
 * - Provides interactive progress updates
 * - Supports dry-run mode
 * - Fault-tolerant: skips records that fail to insert (e.g., constraint violations)
 * - Saves skipped records to a timestamped JSON file for examination
 *
 * Usage:
 *   # Dry-run (fetch data, validate, but don't write to DB):
 *   node airtable-to-postgres-migration.js
 *
 *   # Apply migration (fetch and write to DB):
 *   node airtable-to-postgres-migration.js --apply
 *
 *   # Use cached data (skip Airtable fetch):
 *   node airtable-to-postgres-migration.js --from-cache --apply
 *
 * Required environment variables:
 *   AIRTABLE_API_KEY      - Airtable API key (not needed with --from-cache)
 *   AIRTABLE_BASE_ID      - Airtable base ID (not needed with --from-cache)
 *   DB_CONNECTION_STRING  - PostgreSQL connection string (only with --apply)
 *
 * Output files:
 *   .migration-cache/*.json               - Cached Airtable data
 *   .migration-cache/skipped-records-*.json - Failed records with error details
 */

const { Client } = require('pg')
const fs = require('fs')
const path = require('path')

const AIRTABLE_API_KEY = process.env.AIRTABLE_API_KEY
const AIRTABLE_BASE_ID = process.env.AIRTABLE_BASE_ID
const DB_CONNECTION_STRING = process.env.DB_CONNECTION_STRING

const DEFAULT_PAGE_SIZE = 100
const AIRTABLE_API_BASE = 'https://api.airtable.com/v0'
const CACHE_DIR = path.join(__dirname, '.migration-cache')

const args = new Set(process.argv.slice(2))
const APPLY = args.has('--apply')
const FROM_CACHE = args.has('--from-cache')
const DRY_RUN = !APPLY

const NOW_ISO = new Date().toISOString()

const TABLES = {
  mentors: 'Mentors',
  clientRequests: 'Client Requests',
  reviews: 'Reviews',
  tags: 'Tags',
  moderators: 'Moderators',
}

const skippedRecords = {
  tags: [],
  mentors: [],
  mentorTags: [],
  clientRequests: [],
  reviews: [],
  moderators: [],
}

const MENTOR_STATUSES = new Set(['pending', 'active', 'inactive', 'declined'])
const REQUEST_STATUSES = new Set([
  'pending',
  'contacted',
  'working',
  'done',
  'reschedule',
  'declined',
  'unavailable',
])
const DECLINE_REASONS = new Set(['no_time', 'topic_mismatch', 'helping_others', 'on_break', 'other'])

function requireEnv(value, name) {
  if (!value) {
    throw new Error(`Missing required env var: ${name}`)
  }
  return value
}

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true })
  }
}

function getCachePath(tableName) {
  return path.join(CACHE_DIR, `${tableName}.json`)
}

function saveToCache(tableName, records) {
  ensureCacheDir()
  const cachePath = getCachePath(tableName)
  fs.writeFileSync(cachePath, JSON.stringify(records, null, 2))
  console.log(`✓ Saved ${records.length} records to ${cachePath}`)
}

function loadFromCache(tableName) {
  const cachePath = getCachePath(tableName)
  if (!fs.existsSync(cachePath)) {
    throw new Error(`Cache file not found: ${cachePath}`)
  }
  const data = fs.readFileSync(cachePath, 'utf-8')
  const records = JSON.parse(data)
  console.log(`✓ Loaded ${records.length} records from cache: ${tableName}`)
  return records
}

function saveSkippedRecords() {
  ensureCacheDir()
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const filePath = path.join(CACHE_DIR, `skipped-records-${timestamp}.json`)

  const totalSkipped = Object.values(skippedRecords).reduce((sum, arr) => sum + arr.length, 0)

  if (totalSkipped === 0) {
    console.log('✓ No records were skipped')
    return null
  }

  fs.writeFileSync(filePath, JSON.stringify(skippedRecords, null, 2))
  console.log(`✓ Saved ${totalSkipped} skipped records to ${filePath}`)
  return filePath
}

function parseTimestamp(value) {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function coalesceTimestamp(value) {
  return parseTimestamp(value) || NOW_ISO
}

function normalizeStatus(value, allowed, fallback) {
  if (!value) return fallback
  const v = String(value)
  return allowed.has(v) ? v : fallback
}

function normalizeDeclineReason(value) {
  if (!value) return null
  const v = String(value)
  return DECLINE_REASONS.has(v) ? v : null
}

async function fetchAllRecords(tableName, fields) {
  console.log(`\nFetching ${tableName}...`)
  const records = []
  let offset = ''
  let pageCount = 0

  while (true) {
    const params = new URLSearchParams()
    params.set('pageSize', String(DEFAULT_PAGE_SIZE))
    if (offset) params.set('offset', offset)
    if (fields?.length) {
      for (const f of fields) params.append('fields[]', f)
    }

    const url = `${AIRTABLE_API_BASE}/${encodeURIComponent(AIRTABLE_BASE_ID)}/${encodeURIComponent(tableName)}?${params.toString()}`

    pageCount++
    process.stdout.write(`  Page ${pageCount}: fetching...`)

    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${AIRTABLE_API_KEY}`,
      },
    })

    if (!res.ok) {
      const text = await res.text()
      throw new Error(`Airtable fetch failed (${tableName}): ${res.status} ${text}`)
    }

    const data = await res.json()
    const pageRecords = data.records || []
    records.push(...pageRecords)

    process.stdout.write(` got ${pageRecords.length} records (total: ${records.length})\n`)

    if (!data.offset) break
    offset = data.offset
  }

  console.log(`✓ Fetched ${records.length} records from ${tableName}`)
  return records
}

function extractMentors(records) {
  const mentors = []
  const mentorTags = []

  for (const rec of records) {
    const f = rec.fields || {}
    const legacyId = f['Id'] ?? null

    const status = normalizeStatus(f['Status'], MENTOR_STATUSES, 'pending')

    mentors.push({
      airtable_id: rec.id,
      legacy_id: legacyId,
      slug: f['Alias'] || null,
      name: f['Name'] || '',
      job_title: f['JobTitle'] || null,
      workplace: f['Workplace'] || null,
      about: f['About'] || null,
      details: f['Details'] || null,
      competencies: f['Competencies'] || null,
      experience: f['Experience'] || null,
      price: f['Price'] || null,
      status,
      email: f['Email'] || null,
      telegram: f['Telegram'] || null,
      telegram_chat_id: f['Telegram Chat Id'] || null,
      tg_secret: f['TgSecret'] || null,
      calendar_url: f['Calendly Url'] || null,
      privacy: Boolean(f['privacy'] || false),
      avito: Boolean(f['avito'] || false),
      ex_avito: Boolean(f['ex-avito'] || false),
      sort_order: f['SortOrder'] ?? null,
      login_token: f['MentorLoginToken'] || null,
      login_token_expires_at: parseTimestamp(f['MentorLoginTokenExp']) || null,
      created_at: coalesceTimestamp(f['Created Time']),
      updated_at: coalesceTimestamp(f['Last Modified Time']),
    })

    const tags = Array.isArray(f['Tags Links']) ? f['Tags Links'] : []
    for (const tagId of tags) {
      mentorTags.push({
        mentor_airtable_id: rec.id,
        tag_airtable_id: tagId,
      })
    }
  }

  return { mentors, mentorTags }
}

function extractTags(records) {
  return records
    .map((rec) => ({
      airtable_record_id: rec.id, // Keep for linking purposes
      name: rec.fields?.Name || null,
    }))
    .filter((r) => r.name)
}

function extractClientRequests(records) {
  return records.map((rec) => {
    const f = rec.fields || {}
    const mentorLinks = Array.isArray(f['Mentor']) ? f['Mentor'] : []

    return {
      airtable_id: rec.id,
      mentor_airtable_id: mentorLinks[0] || null,
      email: f['Email'] || null,
      name: f['Name'] || null,
      telegram: f['Telegram'] || null,
      description: f['Description'] || null,
      level: f['Level'] || null,
      status: normalizeStatus(f['Status'], REQUEST_STATUSES, 'pending'),
      created_at: coalesceTimestamp(f['Created Time']),
      updated_at: coalesceTimestamp(f['Last Modified Time']),
      status_changed_at: parseTimestamp(f['Last Status Change']),
      scheduled_at: parseTimestamp(f['Scheduled At']),
      decline_reason: normalizeDeclineReason(f['DeclineReason']),
      decline_comment: f['DeclineComment'] || null,
    }
  })
}

function extractReviews(records) {
  return records.map((rec) => {
    const f = rec.fields || {}
    const requestLinks = Array.isArray(f['Request']) ? f['Request'] : []

    return {
      airtable_id: rec.id,
      request_airtable_id: requestLinks[0] || f['RequestRecordId'] || null,
      complete: f['Complete'] || null,
      helped: f['Helped'] || null,
      one_enough: f['One enough'] || null,
      again: f['Again'] || null,
      nps: f['NPS'] || null,
      mentor_review: f['Mentor Review'] || null,
      platform_review: f['Platform Review'] || null,
      improvements: f['Improvements'] || null,
      created_at: coalesceTimestamp(f['Created At']),
      updated_at: coalesceTimestamp(f['Modified At']),
    }
  })
}

function extractModerators(records) {
  return records.map((rec) => {
    const f = rec.fields || {}

    return {
      airtable_record_id: rec.id, // Keep for reference only
      name: f['Name'] || null,
      telegram: f['Telegram'] || null,
      email: f['Email'] || null,
      role: f['Role'] || 'moderator', // Default to moderator
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    }
  })
}

function validateActiveEmailUniqueness(mentors) {
  const seen = new Map()
  const dupes = []

  for (const m of mentors) {
    if (m.status !== 'active' || !m.email) continue
    const key = m.email.toLowerCase()
    if (seen.has(key)) {
      dupes.push([seen.get(key), m])
    } else {
      seen.set(key, m)
    }
  }

  return dupes
}

function createDbConfig() {
    const config = {
        connectionString: DB_CONNECTION_STRING,
    };

    // Check if DATABASE_URL requires SSL (contains sslmode parameter)
    const databaseUrl = DB_CONNECTION_STRING;
    const requiresSSL = databaseUrl.includes('sslmode=require') ||
                       databaseUrl.includes('sslmode=verify-full') ||
                       databaseUrl.includes('sslmode=verify-ca');

    if (requiresSSL) {
        // Strip sslmode parameter from connection string — node-postgres doesn't
        // support libpq's sslmode and will ignore our ssl config if it's present
        config.connectionString = config.connectionString.replace(/[?&]sslmode=[^&]*/g, (match) =>
            match.startsWith('?') ? '?' : ''
        ).replace(/\?$/, '').replace(/\?&/, '?');

        // Load CA certificate from certs directory (project root)
        // Use process.cwd() instead of __dirname to handle compiled dist/ structure
        const certPath = path.join(process.cwd(), 'certs', 'yandex-ca.crt');
        const ca = fs.readFileSync(certPath, 'utf-8');

        const sslConfig = {
          rejectUnauthorized: true,
          ca: ca,
        };

        config.ssl = sslConfig;

        console.log('\n⚠️ Connecting to PRODUCTION database ⚠️')
    }

    return config;
}

async function run() {
  console.log('='.repeat(60))
  console.log('Airtable to PostgreSQL Migration Script')
  console.log('='.repeat(60))
  console.log(`Mode: ${DRY_RUN ? 'DRY-RUN (no database writes)' : 'APPLY (will write to database)'}`)
  console.log(`Data source: ${FROM_CACHE ? 'LOCAL CACHE' : 'AIRTABLE API'}`)
  console.log('='.repeat(60))

  let mentorsRaw, tagsRaw, requestsRaw, reviewsRaw, moderatorsRaw

  if (FROM_CACHE) {
    console.log('\nLoading data from local cache...')
    try {
      mentorsRaw = loadFromCache(TABLES.mentors)
      tagsRaw = loadFromCache(TABLES.tags)
      requestsRaw = loadFromCache(TABLES.clientRequests)
      reviewsRaw = loadFromCache(TABLES.reviews)
      moderatorsRaw = loadFromCache(TABLES.moderators)
    } catch (err) {
      console.error('Error loading from cache:', err.message)
      console.error('Please run without --from-cache first to fetch and cache data.')
      process.exit(1)
    }
  } else {
    requireEnv(AIRTABLE_API_KEY, 'AIRTABLE_API_KEY')
    requireEnv(AIRTABLE_BASE_ID, 'AIRTABLE_BASE_ID')

    console.log('\nFetching data from Airtable...')
    mentorsRaw = await fetchAllRecords(TABLES.mentors)
    saveToCache(TABLES.mentors, mentorsRaw)

    tagsRaw = await fetchAllRecords(TABLES.tags)
    saveToCache(TABLES.tags, tagsRaw)

    requestsRaw = await fetchAllRecords(TABLES.clientRequests)
    saveToCache(TABLES.clientRequests, requestsRaw)

    reviewsRaw = await fetchAllRecords(TABLES.reviews)
    saveToCache(TABLES.reviews, reviewsRaw)

    moderatorsRaw = await fetchAllRecords(TABLES.moderators)
    saveToCache(TABLES.moderators, moderatorsRaw)

    console.log('\n✓ All data fetched and cached successfully')
  }

  if (APPLY) requireEnv(DB_CONNECTION_STRING, 'DB_CONNECTION_STRING')

  console.log('\nProcessing data...')
  const { mentors: allMentors, mentorTags: allMentorTags } = extractMentors(mentorsRaw)
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
  const mentors = allMentors.filter((m) => {
    const createdAt = m.created_at ? new Date(m.created_at) : null
    const updatedAt = m.updated_at ? new Date(m.updated_at) : null
    const createdRecent = createdAt && createdAt >= twoDaysAgo
    const updatedRecent = updatedAt && updatedAt >= twoDaysAgo
    return createdRecent || updatedRecent
  })
  const filteredMentorIds = new Set(mentors.map((m) => m.airtable_id))
  const mentorTags = allMentorTags.filter((mt) => filteredMentorIds.has(mt.mentor_airtable_id))
  console.log(`  Filtered mentors: ${mentors.length}/${allMentors.length} kept (${allMentors.length - mentors.length} older than 2 days removed)`)
  const tags = extractTags(tagsRaw)
  const allClientRequests = extractClientRequests(requestsRaw)
  const clientRequests = allClientRequests.filter((r) => {
    const createdAt = r.created_at ? new Date(r.created_at) : null
    const updatedAt = r.updated_at ? new Date(r.updated_at) : null
    const createdRecent = createdAt && createdAt >= twoDaysAgo
    const updatedRecent = updatedAt && updatedAt >= twoDaysAgo
    return createdRecent || updatedRecent
  })
  console.log(`  Filtered client_requests: ${clientRequests.length}/${allClientRequests.length} kept (${allClientRequests.length - clientRequests.length} older than 2 days removed)`)
  const allReviews = extractReviews(reviewsRaw)
  const reviews = allReviews.filter((r) => {
    const createdAt = r.created_at ? new Date(r.created_at) : null
    const updatedAt = r.updated_at ? new Date(r.updated_at) : null
    const createdRecent = createdAt && createdAt >= twoDaysAgo
    const updatedRecent = updatedAt && updatedAt >= twoDaysAgo
    return createdRecent || updatedRecent
  })
  console.log(`  Filtered reviews: ${reviews.length}/${allReviews.length} kept (${allReviews.length - reviews.length} older than 2 days removed)`)
  const moderators = extractModerators(moderatorsRaw)

  const dupes = validateActiveEmailUniqueness(mentors)
  if (dupes.length > 0) {
    console.warn(`\n⚠️  WARNING: found ${dupes.length} duplicate active emails`)
    console.warn('Migration will fail due to unique index constraint.')
    for (const [m1, m2] of dupes) {
      console.warn(`  - ${m1.email}: ${m1.name} vs ${m2.name}`)
    }
  }

  console.log('\n' + '='.repeat(60))
  console.log('Data Summary:')
  console.log('='.repeat(60))
  console.log(`Mentors:          ${mentors.length}`)
  console.log(`Tags:             ${tags.length}`)
  console.log(`Mentor-Tag links: ${mentorTags.length}`)
  console.log(`Client Requests:  ${clientRequests.length}`)
  console.log(`Reviews:          ${reviews.length}`)
  console.log(`Moderators:       ${moderators.length}`)
  console.log('='.repeat(60))

  if (DRY_RUN) {
    console.log('\n✓ DRY-RUN COMPLETE: No database writes performed.')
    console.log('\nTo apply changes to the database, run with --apply flag:')
    console.log('  node airtable-to-postgres-migration.js --apply')
    console.log('\nTo use cached data (no Airtable API calls):')
    console.log('  node airtable-to-postgres-migration.js --from-cache --apply')
    return
  }

  console.log('\nConnecting to PostgreSQL...')
  const config = createDbConfig()
  const client = new Client(config)
  await client.connect()
  console.log('✓ Connected to database')

  try {
    console.log('\nStarting transaction...')
    await client.query('BEGIN')

    const tagIdByAirtable = new Map()
    console.log('\nInserting tags...')
    let tagsInserted = 0
    for (let i = 0; i < tags.length; i++) {
      const t = tags[i]
      const savepointName = `tag_${i}`
      try {
        await client.query(`SAVEPOINT ${savepointName}`)
        const res = await client.query(
          `INSERT INTO tags (name, created_at, updated_at)
           VALUES ($1, $2, $3)
           ON CONFLICT (name)
           DO UPDATE SET updated_at = EXCLUDED.updated_at
           RETURNING id`,
          [t.name, NOW_ISO, NOW_ISO]
        )
        tagIdByAirtable.set(t.airtable_record_id, res.rows[0].id)
        tagsInserted++
        await client.query(`RELEASE SAVEPOINT ${savepointName}`)
      } catch (err) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`)
        skippedRecords.tags.push({
          record: t,
          error: err.message,
          code: err.code,
        })
        console.warn(`  ⚠️  Skipped tag "${t.name}": ${err.message}`)
      }
    }
    console.log(`✓ Inserted ${tagsInserted}/${tags.length} tags (${skippedRecords.tags.length} skipped)`)
    await client.query('COMMIT')

    const mentorIdByAirtable = new Map()
    console.log('\nInserting mentors...')
    await client.query('BEGIN')
    // await client.query(`DELETE FROM mentors`)
    let mentorsInserted = 0
    for (let i = 0; i < mentors.length; i++) {
      const m = mentors[i]
      const savepointName = `mentor_${i}`
      try {
        await client.query(`SAVEPOINT ${savepointName}`)
        const res = await client.query(
          `INSERT INTO mentors (
            airtable_id, legacy_id, slug, name, job_title, workplace, about, details,
            competencies, experience, price, status, email, telegram, telegram_chat_id,
            tg_secret, calendar_url, privacy, avito, ex_avito, sort_order,
            login_token, login_token_expires_at, created_at, updated_at
          )
          VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25
          )
          ON CONFLICT (airtable_id)
          DO UPDATE SET
            legacy_id = EXCLUDED.legacy_id,
            slug = EXCLUDED.slug,
            name = EXCLUDED.name,
            job_title = EXCLUDED.job_title,
            workplace = EXCLUDED.workplace,
            about = EXCLUDED.about,
            details = EXCLUDED.details,
            competencies = EXCLUDED.competencies,
            experience = EXCLUDED.experience,
            price = EXCLUDED.price,
            status = EXCLUDED.status,
            email = EXCLUDED.email,
            telegram = EXCLUDED.telegram,
            telegram_chat_id = EXCLUDED.telegram_chat_id,
            tg_secret = EXCLUDED.tg_secret,
            calendar_url = EXCLUDED.calendar_url,
            privacy = EXCLUDED.privacy,
            avito = EXCLUDED.avito,
            ex_avito = EXCLUDED.ex_avito,
            sort_order = EXCLUDED.sort_order,
            login_token = EXCLUDED.login_token,
            login_token_expires_at = EXCLUDED.login_token_expires_at,
            updated_at = EXCLUDED.updated_at
          RETURNING id`,
          [
            m.airtable_id,
            m.legacy_id,
            m.slug,
            m.name,
            m.job_title,
            m.workplace,
            m.about,
            m.details,
            m.competencies,
            m.experience,
            m.price,
            m.status,
            m.email,
            m.telegram,
            m.telegram_chat_id,
            m.tg_secret,
            m.calendar_url,
            m.privacy,
            m.avito,
            m.ex_avito,
            m.sort_order,
            m.login_token,
            m.login_token_expires_at,
            m.created_at,
            m.updated_at,
          ]
        )
        mentorIdByAirtable.set(m.airtable_id, res.rows[0].id)
        mentorsInserted++
        await client.query(`RELEASE SAVEPOINT ${savepointName}`)

        if (mentorsInserted % 100 === 0) {
          console.log(`  ✓ Inserted ${mentorsInserted}/${mentors.length} mentors so far...`)
        }
      } catch (err) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`)
        skippedRecords.mentors.push({
          record: m,
          error: err.message,
          code: err.code,
        })
        console.warn(`  ⚠️  Skipped mentor "${m.name}" (${m.email}): ${err.message}`)
      }
    }
    await client.query('COMMIT')
    console.log(`✓ Inserted ${mentorsInserted}/${mentors.length} mentors (${skippedRecords.mentors.length} skipped)`)

    console.log('\nInserting mentor_tags...')
    await client.query('BEGIN')
    // await client.query(`DELETE FROM mentor_tags`)
    let mentorTagsInserted = 0
    for (let i = 0; i < mentorTags.length; i++) {
      const mt = mentorTags[i]
      const mentorId = mentorIdByAirtable.get(mt.mentor_airtable_id)
      const tagId = tagIdByAirtable.get(mt.tag_airtable_id)
      if (!mentorId || !tagId) {
        skippedRecords.mentorTags.push({
          record: mt,
          error: 'Missing mentor_id or tag_id reference',
          code: 'MISSING_REFERENCE',
        })
        continue
      }

      const savepointName = `mentor_tag_${i}`
      try {
        await client.query(`SAVEPOINT ${savepointName}`)
        await client.query(
          `INSERT INTO mentor_tags (mentor_id, tag_id, created_at)
           VALUES ($1, $2, $3)
           ON CONFLICT DO NOTHING`,
          [mentorId, tagId, NOW_ISO]
        )
        mentorTagsInserted++
        await client.query(`RELEASE SAVEPOINT ${savepointName}`)

        if (mentorTagsInserted % 1000 === 0) {
          console.log(`  ✓ Inserted ${mentorTagsInserted}/${mentorTags.length} mentor_tags so far...`)
        }
      } catch (err) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`)
        skippedRecords.mentorTags.push({
          record: mt,
          error: err.message,
          code: err.code,
        })
        console.warn(`  ⚠️  Skipped mentor_tag (mentor: ${mentorId}, tag: ${tagId}): ${err.message}`)
      }
    }
    await client.query('COMMIT')
    console.log(`✓ Inserted ${mentorTagsInserted}/${mentorTags.length} mentor_tags (${skippedRecords.mentorTags.length} skipped)`)

    const requestIdByAirtable = new Map()
    console.log('\nInserting client_requests...')
    await client.query('BEGIN')
    //await client.query(`DELETE FROM client_requests`)
    let requestsInserted = 0
    for (let i = 0; i < clientRequests.length; i++) {
      const r = clientRequests[i]
      const mentorId = r.mentor_airtable_id ? mentorIdByAirtable.get(r.mentor_airtable_id) : null
      const savepointName = `request_${i}`
      try {
        await client.query(`SAVEPOINT ${savepointName}`)
        const res = await client.query(
          `INSERT INTO client_requests (
            airtable_id, mentor_id, email, name, telegram, description, level, status,
            created_at, updated_at, status_changed_at, scheduled_at, decline_reason, decline_comment
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
          ON CONFLICT (airtable_id)
          DO UPDATE SET
            mentor_id = EXCLUDED.mentor_id,
            email = EXCLUDED.email,
            name = EXCLUDED.name,
            telegram = EXCLUDED.telegram,
            description = EXCLUDED.description,
            level = EXCLUDED.level,
            status = EXCLUDED.status,
            updated_at = EXCLUDED.updated_at,
            status_changed_at = EXCLUDED.status_changed_at,
            scheduled_at = EXCLUDED.scheduled_at,
            decline_reason = EXCLUDED.decline_reason,
            decline_comment = EXCLUDED.decline_comment
          RETURNING id`,
          [
            r.airtable_id,
            mentorId,
            r.email,
            r.name,
            r.telegram,
            r.description,
            r.level,
            r.status,
            r.created_at,
            r.updated_at,
            r.status_changed_at,
            r.scheduled_at,
            r.decline_reason,
            r.decline_comment,
          ]
        )
        requestIdByAirtable.set(r.airtable_id, res.rows[0].id)
        requestsInserted++
        await client.query(`RELEASE SAVEPOINT ${savepointName}`)

        if (requestsInserted % 1000 === 0) {
          console.log(`  ✓ Inserted ${requestsInserted}/${clientRequests.length} client_requests so far...`)
        }
      } catch (err) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`)
        skippedRecords.clientRequests.push({
          record: r,
          error: err.message,
          code: err.code,
        })
        console.warn(`  ⚠️  Skipped client_request "${r.name}" (${r.email}): ${err.message}`)
      }
    }
    console.log(`✓ Inserted ${requestsInserted}/${clientRequests.length} client_requests (${skippedRecords.clientRequests.length} skipped)`)

    console.log('\nInserting reviews...')
    // await client.query(`DELETE FROM reviews`)

    let reviewsInserted = 0
    for (let i = 0; i < reviews.length; i++) {
      const rv = reviews[i]
      if (!rv.request_airtable_id) {
        skippedRecords.reviews.push({
          record: rv,
          error: 'Missing request_airtable_id',
          code: 'MISSING_REFERENCE',
        })
        continue
      }
      const requestId = requestIdByAirtable.get(rv.request_airtable_id)
      if (!requestId) {
        skippedRecords.reviews.push({
          record: rv,
          error: 'Request not found in database',
          code: 'MISSING_REFERENCE',
        })
        continue
      }

      const savepointName = `review_${i}`
      try {
        await client.query(`SAVEPOINT ${savepointName}`)
        await client.query(
          `INSERT INTO reviews (
            airtable_id, client_request_id, complete, helped, one_enough, again, nps,
            mentor_review, platform_review, improvements, created_at, updated_at
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          ON CONFLICT (airtable_id)
          DO UPDATE SET
            client_request_id = EXCLUDED.client_request_id,
            complete = EXCLUDED.complete,
            helped = EXCLUDED.helped,
            one_enough = EXCLUDED.one_enough,
            again = EXCLUDED.again,
            nps = EXCLUDED.nps,
            mentor_review = EXCLUDED.mentor_review,
            platform_review = EXCLUDED.platform_review,
            improvements = EXCLUDED.improvements,
            updated_at = EXCLUDED.updated_at`,
          [
            rv.airtable_id,
            requestId,
            rv.complete,
            rv.helped,
            rv.one_enough,
            rv.again,
            rv.nps,
            rv.mentor_review,
            rv.platform_review,
            rv.improvements,
            rv.created_at,
            rv.updated_at,
          ]
        )
        reviewsInserted++
        await client.query(`RELEASE SAVEPOINT ${savepointName}`)
      } catch (err) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`)
        skippedRecords.reviews.push({
          record: rv,
          error: err.message,
          code: err.code,
        })
        console.warn(`  ⚠️  Skipped review ${rv.airtable_id} (request: ${requestId}): ${err.message}`)
      }
    }
    console.log(`✓ Inserted ${reviewsInserted}/${reviews.length} reviews (${skippedRecords.reviews.length} skipped)`)

    console.log('\nInserting moderators...')
    let moderatorsInserted = 0
    for (let i = 0; i < moderators.length; i++) {
      const m = moderators[i]
      if (!m.name) {
        skippedRecords.moderators.push({
          record: m,
          error: 'Missing name',
          code: 'MISSING_REQUIRED_FIELD',
        })
        continue
      }

      const savepointName = `moderator_${i}`
      try {
        await client.query(`SAVEPOINT ${savepointName}`)
        // Use email as unique identifier, fall back to name if no email
        const uniqueKey = m.email || m.name
        const res = await client.query(
          `SELECT id FROM moderators WHERE email = $1 OR (email IS NULL AND name = $2)`,
          [m.email, m.name]
        )

        if (res.rows.length > 0) {
          // Update existing moderator
          await client.query(
            `UPDATE moderators
             SET name = $1, telegram = $2, email = $3, role = $4, updated_at = $5
             WHERE id = $6`,
            [m.name, m.telegram, m.email, m.role, m.updated_at, res.rows[0].id]
          )
        } else {
          // Insert new moderator
          await client.query(
            `INSERT INTO moderators (name, telegram, email, role, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [m.name, m.telegram, m.email, m.role, m.created_at, m.updated_at]
          )
        }
        moderatorsInserted++
        await client.query(`RELEASE SAVEPOINT ${savepointName}`)
      } catch (err) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`)
        skippedRecords.moderators.push({
          record: m,
          error: err.message,
          code: err.code,
        })
        console.warn(`  ⚠️  Skipped moderator "${m.name}": ${err.message}`)
      }
    }
    console.log(`✓ Inserted/updated ${moderatorsInserted}/${moderators.length} moderators (${skippedRecords.moderators.length} skipped)`)

    console.log('\nResetting legacy_id sequence...')
    await client.query(
      `SELECT setval(pg_get_serial_sequence('mentors','legacy_id'),
        COALESCE((SELECT MAX(legacy_id) FROM mentors), 1), true)`
    )
    console.log('✓ Sequence reset')

    console.log('\nCommitting transaction...')
    await client.query('COMMIT')
    console.log('✓ Transaction committed')

    // Save skipped records to file
    const skippedFile = saveSkippedRecords()

    console.log('\n' + '='.repeat(60))
    console.log('✓ MIGRATION COMPLETED')
    console.log('='.repeat(60))

    const totalSkipped = Object.values(skippedRecords).reduce((sum, arr) => sum + arr.length, 0)
    if (totalSkipped > 0) {
      console.log(`\n⚠️  ${totalSkipped} records were skipped due to errors:`)
      console.log(`   - Tags: ${skippedRecords.tags.length}`)
      console.log(`   - Mentors: ${skippedRecords.mentors.length}`)
      console.log(`   - Mentor Tags: ${skippedRecords.mentorTags.length}`)
      console.log(`   - Client Requests: ${skippedRecords.clientRequests.length}`)
      console.log(`   - Reviews: ${skippedRecords.reviews.length}`)
      console.log(`   - Moderators: ${skippedRecords.moderators.length}`)
      console.log(`\nSkipped records saved to: ${skippedFile}`)
    } else {
      console.log('\n✓ All records processed successfully (no errors)')
    }
  } catch (err) {
    console.error('\n' + '='.repeat(60))
    console.error('✗ MIGRATION FAILED')
    console.error('='.repeat(60))
    console.error('\nError details:')
    console.error(err)
    console.error('\nRolling back transaction...')
    await client.query('ROLLBACK')
    console.error('✓ Rollback complete')

    // Save skipped records even on failure
    const skippedFile = saveSkippedRecords()
    if (skippedFile) {
      console.error(`\nSkipped records saved to: ${skippedFile}`)
    }

    throw err
  } finally {
    await client.end()
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
