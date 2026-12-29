import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getById: vi.fn(),
  delete: vi.fn(),
  sync: vi.fn(),
  remember: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findFirst: async () => ({ id: 'int-1', settings: { importPlannedWorkouts: true } })
    },
    event: { count: async () => 0 },
    syncQueue: { create: h.remember }
  }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { getById: h.getById, delete: h.delete }
}))
vi.mock('../../../../../server/utils/intervals-sync', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  syncPlannedWorkoutToIntervals: h.sync
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: async () => false
}))

const { planningTools } = await import('../../../../../server/utils/ai-tools/planning')
const tools = planningTools('user-1', 'UTC', {} as any)
const options = { toolCallId: '1', messages: [], context: {} }

const workout = (managedBy: string) => ({
  id: 'pw-1',
  externalId: '123',
  managedBy,
  date: new Date('2026-02-19T00:00:00Z'),
  publishTargets: []
})

describe.each(['delete_planned_workout', 'delete_workout'] as const)('%s', (name) => {
  const run = () => (tools[name] as any).execute({ workout_id: 'pw-1' }, options)

  beforeEach(() => {
    vi.clearAllMocks()
    h.sync.mockResolvedValue({ success: true, synced: true })
  })

  it('removes the published event', async () => {
    h.getById.mockResolvedValue(workout('COACH_WATTS'))
    await expect(run()).resolves.toMatchObject({ success: true })
    expect(h.sync).toHaveBeenCalledWith('DELETE', { id: 'pw-1', externalId: '123' }, 'user-1')
    expect(h.delete).toHaveBeenCalledWith('pw-1', 'user-1')
  })

  it("leaves the athlete's own event on Intervals.icu", async () => {
    h.getById.mockResolvedValue(workout('USER'))
    await expect(run()).resolves.toMatchObject({
      success: true,
      message: expect.stringContaining('stays in Intervals.icu')
    })
    expect(h.sync).not.toHaveBeenCalled()
    expect(h.remember).toHaveBeenCalledOnce()
    expect(h.delete).toHaveBeenCalled()
  })
})

describe.each(['delete_planned_workout', 'delete_workout'] as const)('%s by date', (name) => {
  const run = (current_date: string) =>
    (tools[name] as any).execute({ workout_id: 'pw-1', current_date }, options)

  beforeEach(() => {
    vi.clearAllMocks()
    h.getById.mockResolvedValue(workout('COACH_WATTS'))
    h.delete.mockImplementation(async (_id, _userId, beforeDelete) => {
      const stored = workout('COACH_WATTS')
      await beforeDelete(stored, {
        plannedWorkout: { findUniqueOrThrow: async () => ({ ...stored, externalId: 'local' }) },
        syncQueue: { create: h.remember }
      })
    })
  })

  it('keeps a session that has moved to another day', async () => {
    const result = await run('2026-02-18')

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining('on 2026-02-19 now, not on 2026-02-18')
    })
    expect(h.sync).not.toHaveBeenCalled()
    expect(h.remember).not.toHaveBeenCalled()
  })

  it('deletes a session that is still on that day', async () => {
    await expect(run('2026-02-19')).resolves.toMatchObject({ success: true })
  })

  it('needs the date from the chat model, and not from an outside client', () => {
    const schema = (mcpContext?: any) =>
      (planningTools('user-1', 'UTC', {} as any, mcpContext)[name] as any).inputSchema

    expect(schema().safeParse({ workout_id: 'pw-1' }).success).toBe(false)
    expect(schema({}).safeParse({ workout_id: 'pw-1' }).success).toBe(true)
  })
})
