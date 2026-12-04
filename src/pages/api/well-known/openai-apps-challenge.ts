import type { NextApiRequest, NextApiResponse } from 'next'
import { withObservability } from '@/lib/with-observability'

/**
 * Domain verification for the ChatGPT app built on /api/mcp. OpenAI fetches
 * /.well-known/openai-apps-challenge (rewritten here in next.config.js) and
 * expects the exact token from the submission form, as plain text.
 */
function handler(req: NextApiRequest, res: NextApiResponse): void {
  const token = process.env.OPENAI_APPS_CHALLENGE_TOKEN?.trim()
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD')
    res.status(405).end()
    return
  }
  if (!token) {
    res.status(404).end()
    return
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.status(200).send(token)
}

export default withObservability(handler)
