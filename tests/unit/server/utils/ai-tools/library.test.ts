import { describe, expect, it, vi } from 'vitest'
import { getToolsWithContext } from '../../../../../server/utils/ai-tools'
import { isMutatingChatTool } from '../../../../../server/utils/chat/turns'

const create = vi.hoisted(() => vi.fn(async (_args: any) => ({ id: 't1' })))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { workoutTemplate: { create } } }))

describe('save_to_workout_library approval (CW-1242)', () => {
  it.each([true, false])('follows the approval setting of the athlete: %s', async (required) => {
    const tools = getToolsWithContext('user-1', 'UTC', { aiRequireToolApproval: required } as any)

    expect(await (tools.save_to_workout_library as any).needsApproval()).toBe(required)
    expect(tools.search_workout_library).not.toHaveProperty('needsApproval')
  })

  it('names the sport of the type when the coach gives none', async () => {
    const tools = getToolsWithContext('user-1', 'UTC', {} as any)
    const result = await (tools.save_to_workout_library as any).execute({
      title: 'Strength',
      type: 'Gym',
      structuredWorkout: { exercises: [{ name: 'Squat', sets: 3, reps: '8' }] },
      durationSec: 1800
    })
    expect(result).toMatchObject({ success: true })
    expect(create.mock.lastCall![0].data.sport).toBe('Strength')
  })

  it.each([
    [0, true],
    [40, undefined],
    [undefined, undefined]
  ])('marks a load of %s as entered: %s', async (tss, mark) => {
    const tools = getToolsWithContext('user-1', 'UTC', {} as any)
    await (tools.save_to_workout_library as any).execute({
      title: 'Strength',
      type: 'Gym',
      structuredWorkout: { exercises: [{ name: 'Squat', sets: 3, reps: '8' }] },
      durationSec: 1800,
      tss
    })
    expect(create.mock.lastCall![0].data.structuredWorkout.isLoadHandSet).toBe(mark)
  })

  it('is treated as a tool that changes data', () => {
    expect(isMutatingChatTool('save_to_workout_library')).toBe(true)
  })
})
