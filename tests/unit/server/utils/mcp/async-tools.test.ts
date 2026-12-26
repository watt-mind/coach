import { describe, expect, it, vi } from 'vitest'
import { getToolsWithContext } from '../../../../../server/utils/ai-tools'
import { listAvailableMcpToolNames } from '../../../../../server/utils/mcp/tool-availability'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))

const settings = { nutritionTrackingEnabled: true } as any
const asyncTools = ['analyze_activity', 'generate_report', 'sync_data']
const names = (...phases: ('read' | 'write' | 'async')[]) => [
  ...listAvailableMcpToolNames('user-1', 'UTC', settings, new Set(phases))
]

describe('MCP tools that the chat leaves out (CW-1437)', () => {
  it('offers them in the async phase only, and has a tool for each', () => {
    expect(names('read', 'write', 'async')).toEqual(expect.arrayContaining(asyncTools))
    expect(names('read', 'write').filter((name) => asyncTools.includes(name))).toEqual([])
    expect(names('read', 'write', 'async')).not.toContain('report_bug')

    const registry = getToolsWithContext('user-1', 'UTC', settings, undefined, undefined, {
      scopes: new Set(),
      enabledPhases: new Set(['async'])
    })
    expect(Object.keys(registry)).toEqual(expect.arrayContaining(asyncTools))
  })

  it('still hides them from the chat', () => {
    const chat = Object.keys(getToolsWithContext('user-1', 'UTC', settings))
    expect(chat.filter((name) => asyncTools.includes(name))).toEqual([])
  })
})
