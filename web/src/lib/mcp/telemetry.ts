/**
 * Metrics and product analytics for the MCP server.
 *
 * Only tool names, outcomes, counts and which filter kinds were used are
 * recorded. Search text is never logged or sent anywhere: people may type
 * anything into an assistant.
 */

import { mcpResultsReturned, mcpToolCalls, mcpToolDuration } from '@/lib/metrics'
import { getPostHogServerClient } from '@/lib/posthog-server'

export type ToolStatus = 'ok' | 'not_found' | 'error'

export interface ToolCallDetails {
  results?: number
  total?: number
  has_query?: boolean
  filters?: string[]
}

export function recordToolCall(
  tool: string,
  status: ToolStatus,
  startedAt: number,
  details: ToolCallDetails = {}
): void {
  try {
    mcpToolCalls.inc({ tool, status })
    mcpToolDuration.observe({ tool }, (Date.now() - startedAt) / 1000)
    if (details.results !== undefined) mcpResultsReturned.observe({ tool }, details.results)
  } catch {
    // Metrics must never break a tool call.
  }

  try {
    getPostHogServerClient()?.capture({
      distinctId: 'mcp-server',
      event: 'mcp_tool_called',
      properties: {
        tool,
        status,
        results_count: details.results,
        matched_count: details.total,
        has_query: details.has_query,
        filters: details.filters,
        $process_person_profile: false,
      },
    })
  } catch {
    // Analytics are best-effort.
  }
}
