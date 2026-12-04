#!/usr/bin/env node
/**
 * Renders listing screenshots of the GetMentor MCP mentor cards.
 *
 * Calls the live MCP server like a host would (tools/call + resources/read),
 * renders the ui:// widget in a minimal MCP Apps host frame and saves PNGs
 * cropped to the app response (what the Claude directory asks for).
 *
 * Usage (Playwright is not a project dependency):
 *   npx -y -p playwright@1 node scripts/mcp-screenshots.mjs \
 *     [--url https://getmentor.dev/api/mcp] [--out docs/mcp/screenshots]
 *   (first run: npx -y playwright@1 install chromium)
 */
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), [])
)
const SERVER = args.url || 'https://getmentor.dev/api/mcp'
const OUT = args.out || 'docs/mcp/screenshots'
// About the width of a chat column; at 2x the PNGs are 1520px wide.
const WIDTH = 760
const WIDGET_URI = 'ui://getmentor/mentor-cards-v1.html'

const SCENARIOS = [
  {
    file: '1-search-go-interview-en.png',
    tool: 'search_mentors',
    locale: 'en-US',
    theme: 'light',
    args: { query: 'go, golang, interview, собеседование', limit: 4 },
  },
  {
    file: '2-search-free-product-en.png',
    tool: 'search_mentors',
    locale: 'en-US',
    theme: 'light',
    args: { tags: ['Product Management'], max_price_rub: 0, limit: 3 },
  },
  {
    file: '3-search-teamlead-dark-en.png',
    tool: 'search_mentors',
    locale: 'en-US',
    theme: 'dark',
    args: { tags: ['Team Lead/Management'], experience: ['10+'], max_price_rub: 5000, limit: 3 },
  },
  {
    file: '4-profile-en.png',
    tool: 'get_mentor_profile',
    locale: 'en-US',
    theme: 'light',
    fromFirstOf: 0,
  },
  {
    file: '5-search-ru.png',
    tool: 'search_mentors',
    locale: 'ru-RU',
    theme: 'light',
    args: { query: 'system design, архитектура', limit: 3 },
  },
  {
    file: '6-profile-ru.png',
    tool: 'get_mentor_profile',
    locale: 'ru-RU',
    theme: 'light',
    fromFirstOf: 4,
  },
]

let nextId = 1
async function rpc(method, params) {
  const res = await fetch(SERVER, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  })
  const text = await res.text()
  const json = text.startsWith('{')
    ? text
    : text
        .split('\n')
        .find((l) => l.startsWith('data: '))
        ?.slice(6)
  const body = JSON.parse(json || '{}')
  if (body.error) throw new Error(`${method}: ${body.error.message}`)
  return body.result
}

const hostPage = (
  html,
  result,
  locale,
  theme
) => `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:${
  theme === 'dark' ? '#1a1a1a' : '#f5f5f4'
}"><iframe id="f" style="width:100%;height:400px;border:0;display:block"></iframe><script>
const f = document.getElementById('f');
window.addEventListener('message', (e) => {
  const m = e.data || {};
  if (m.method === 'ui/initialize') f.contentWindow.postMessage({ jsonrpc: '2.0', id: m.id, result: {
    protocolVersion: '2026-01-26', hostInfo: { name: 'screenshot-host', version: '1' }, hostCapabilities: {},
    hostContext: { locale: ${JSON.stringify(locale)}, theme: ${JSON.stringify(theme)} } } }, '*');
  if (m.method === 'ui/notifications/initialized') f.contentWindow.postMessage({ jsonrpc: '2.0',
    method: 'ui/notifications/tool-result', params: ${JSON.stringify(result)
      .split('</')
      .join('<\\/')} }, '*');
  if (m.method === 'ui/notifications/size-changed' && m.params && m.params.height) f.style.height = m.params.height + 'px';
});
f.srcdoc = ${JSON.stringify(html).split('</').join('<\\/')};
</script></body></html>`

const resource = await rpc('resources/read', { uri: WIDGET_URI })
const html = resource.contents[0].text
await mkdir(OUT, { recursive: true })

const browser = await chromium.launch()
const results = []
for (const [i, sc] of SCENARIOS.entries()) {
  let toolArgs = sc.args
  if (sc.tool === 'get_mentor_profile') {
    const slug = results[sc.fromFirstOf]?.structuredContent?.mentors?.[0]?.slug
    if (!slug) throw new Error(`no mentor to show for ${sc.file}`)
    toolArgs = { slug }
  }
  const result = await rpc('tools/call', { name: sc.tool, arguments: toolArgs })
  results[i] = result
  const page = await browser.newPage({
    viewport: { width: WIDTH, height: 600 },
    deviceScaleFactor: 2,
  })
  await page.setContent(hostPage(html, result, sc.locale, sc.theme))
  await page.waitForTimeout(1500)
  await page.screenshot({ path: path.join(OUT, sc.file), fullPage: true })
  await page.close()
  console.log('saved', path.join(OUT, sc.file))
}
await browser.close()
