import { it, expect, vi, beforeEach } from 'vitest'
import { workoutTools } from '../../../../../server/utils/ai-tools/workouts'
import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'
const { getById, update, create, planned, savePlan, search } = vi.hoisted(() => ({
  getById: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  planned: vi.fn(),
  savePlan: vi.fn(),
  search: vi.fn(async () => [])
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getById,
    update,
    create,
    getForUser: search,
    count: async () => 0
  }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { getById: planned }
}))
vi.mock('../../../../../server/utils/planned-workout-service', () => ({
  updatePlannedWorkoutForUser: savePlan
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn()
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: async () => false
}))
const tools = workoutTools('runner', 'America/Denver', { aiRequireToolApproval: true } as any)
const conflict = { code: 'P2025', message: 'Record changed' }
beforeEach(() => vi.resetAllMocks())
it.each([true, false])(
  'keeps a concurrent note edit instead of replacing it on retry (planned %s)',
  async (isPlanned) => {
    const read = isPlanned ? planned : getById
    const write = isPlanned ? savePlan : update
    const field = isPlanned ? 'description' : 'notes'
    read.mockResolvedValueOnce({ [field]: 'Hills' }).mockResolvedValueOnce({ [field]: 'Knee pain' })
    write.mockRejectedValueOnce(conflict).mockResolvedValueOnce({})
    const result = await tools.update_workout_notes.execute!(
      { workout_id: 'run', notes: 'Flat route', mode: 'REPLACE' },
      {} as any
    )
    expect(isWriteRefusal(result)).toBe(true)
    expect(write).toHaveBeenCalledTimes(1)
  }
)

it.each([true, false])(
  'does not append the same paragraph twice (planned %s)',
  async (isPlanned) => {
    const read = isPlanned ? planned : getById
    const write = isPlanned ? savePlan : update
    const field = isPlanned ? 'description' : 'notes'
    let saved = 'Hills'
    read.mockImplementation(async () => ({ [field]: saved }))
    write.mockImplementation(async (...args) => {
      saved = args[isPlanned ? 2 : 1][field]
    })
    for (let i = 0; i < 2; i++)
      await tools.update_workout_notes.execute!(
        { workout_id: 'run', notes: 'Felt strong' },
        {} as any
      )
    expect(saved).toBe('Hills\n\nFelt strong')
    expect(write).toHaveBeenCalledTimes(1)
  }
)

it('keeps a tag added between reading and saving', async () => {
  let stored = ['icu:race', 'trail']
  getById.mockImplementation(async () => ({ id: 'run', tags: stored }))
  update.mockImplementation(async (id, data, condition) => {
    if (!stored.includes('rain')) stored = [...stored, 'rain']
    if (condition?.tags?.equals && condition.tags.equals.length !== stored.length) throw conflict
    stored = data.tags
    return { id, tags: stored }
  })
  const result = await tools.update_workout_tags.execute!(
    { workout_id: 'run', add_tags: ['tempo'] },
    {} as any
  )
  expect(result).toMatchObject({
    success: true,
    workout: { tags: ['icu:race', 'rain', 'tempo', 'trail'] }
  })
  expect(stored).toContain('rain')
})

it('anchors yearless manual workouts to the local year and rejects impossible ISO days', async () => {
  vi.useFakeTimers({ now: new Date('2027-01-01T04:00Z'), toFake: ['Date'] })
  try {
    create.mockImplementation(async (data) => ({ ...data, id: 'ride' }))
    const run = { title: 'Evening run', type: 'Run', duration_seconds: 1800, tss: 25 }
    await tools.create_manual_workout.execute!({ ...run, date: '12-31' }, {} as any)
    expect(create.mock.calls[0]![0].date).toEqual(new Date('2026-12-31T19:00Z'))
    const result = await tools.create_manual_workout.execute!(
      { ...run, date: '2026-02-30T12:00:00Z' },
      {} as any
    )
    expect(isWriteRefusal(result)).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it('does not drop an invalid local day and return unrelated workouts', async () => {
  const result = await tools.search_workouts.execute!({ date: '2026-02-30' }, {} as any)
  expect(result).toMatchObject({ error_code: 'INVALID_CALENDAR_DATE' })
  expect(search).not.toHaveBeenCalled()
})
