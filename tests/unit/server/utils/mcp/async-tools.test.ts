import { describe, expect, it, vi } from 'vitest'
import { getToolsWithContext } from '../../../../../server/utils/ai-tools'
import { listAvailableMcpToolNames } from '../../../../../server/utils/mcp/tool-availability'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))

const settings = { nutritionTrackingEnabled: true } as any
const paidTools = ['analyze_activity', 'generate_report', 'sync_data']
const phases = new Set(['read', 'write', 'async'] as const)

describe('MCP tools that stay unavailable because of their AI cost (CW-1437)', () => {
  it('offers the other async tools only', () => {
    const names = [...listAvailableMcpToolNames('user-1', 'UTC', settings, phases)]
    expect(names).toEqual(
      expect.arrayContaining(['generate_planned_workout_structure', 'generate_athlete_profile'])
    )
    expect(names.filter((name) => paidTools.includes(name))).toEqual([])
  })

  it('has no such tool to run, for MCP or for the chat', () => {
    const mcp = getToolsWithContext('user-1', 'UTC', settings, undefined, undefined, {
      scopes: new Set(['ai:generate']),
      enabledPhases: phases
    })
    const chat = getToolsWithContext('user-1', 'UTC', settings)
    for (const registry of [mcp, chat]) {
      expect(Object.keys(registry).filter((name) => paidTools.includes(name))).toEqual([])
    }
  })
})
