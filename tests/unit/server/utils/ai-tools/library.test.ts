import { describe, expect, it, vi } from 'vitest'
import { getToolsWithContext } from '../../../../../server/utils/ai-tools'
import { isMutatingChatTool } from '../../../../../server/utils/chat/turns'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))

describe('save_to_workout_library approval (CW-1242)', () => {
  it.each([true, false])('follows the approval setting of the athlete: %s', async (required) => {
    const tools = getToolsWithContext('user-1', 'UTC', { aiRequireToolApproval: required } as any)

    expect(await (tools.save_to_workout_library as any).needsApproval()).toBe(required)
    expect(tools.search_workout_library).not.toHaveProperty('needsApproval')
  })

  it('is treated as a tool that changes data', () => {
    expect(isMutatingChatTool('save_to_workout_library')).toBe(true)
  })
})
