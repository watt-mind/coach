import { it, expect, vi, beforeEach } from 'vitest'
import { workoutTools } from '../../../../../server/utils/ai-tools/workouts'
import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'
const editWorkout = vi.hoisted(() =>
  vi.fn(async (_user, row, data, _extra?: any, merge?: (stored: any) => any) => ({
    ...data,
    ...merge?.(row),
    id: 'run'
  }))
)
vi.mock('../../../../../server/utils/services/workoutEditService', () => ({ editWorkout }))
const { getById, update, create, planned, savePlan, search } = vi.hoisted(() => ({
  getById: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  planned: vi.fn(),
  savePlan: vi.fn(),
  search: vi.fn(async (): Promise<{ id: string; date: Date; durationSec: number }[]> => [])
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
    const results = []
    for (let i = 0; i < 2; i++)
      results.push(
        await tools.update_workout_notes.execute!(
          { workout_id: 'run', notes: 'Felt strong' },
          {} as any
        )
      )
    expect(results[1]).toMatchObject({
      success: true,
      added: false,
      message: expect.stringMatching(/nothing was added/i)
    })
    expect(saved).toBe('Hills\n\nFelt strong')
    expect(write).toHaveBeenCalledTimes(1)
  }
)

it('keeps a tag added between reading and saving', async () => {
  getById.mockResolvedValue({ id: 'run', tags: ['icu:race', 'trail'] })
  editWorkout.mockImplementation(async (_user, _row, _data, _extra, merge) => ({
    id: 'run',
    ...merge!({ tags: ['icu:race', 'trail', 'rain'] })
  }))
  const change = (fields: object) =>
    tools.update_workout_tags.execute!({ workout_id: 'run', ...fields }, {} as any)

  expect(await change({ add_tags: ['tempo'] })).toMatchObject({
    success: true,
    workout: { tags: ['icu:race', 'rain', 'tempo', 'trail'] }
  })
  const refused = await change({ set_local_tags: ['tempo'] })
  expect(refused).toMatchObject({ error: expect.stringMatching(/read.*ask/i) })
  expect(isWriteRefusal(refused)).toBe(true)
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

it('uses the last December and requires fixed days across approvals', async () => {
  vi.useFakeTimers({ now: new Date('2027-01-02T18:00Z'), toFake: ['Date'] })
  try {
    getById.mockResolvedValue({ id: 'run', date: new Date('2026-12-29') })
    const change = (date: string) =>
      tools.update_workout.execute!({ workout_id: 'run', date }, {} as any)
    await change('12-30')
    expect(editWorkout.mock.calls[0]?.[2].date).toEqual(new Date('2026-12-30T19:00Z'))
    expect(await change('2027-01-03')).toMatchObject({ error: expect.stringMatching(/future/i) })
    for (const date of ['Friday', 'Monday', 'yesterday', 'today', 'tomorrow']) {
      for (const result of [
        await change(date),
        await tools.create_manual_workout.execute!(
          { date, title: 'Run', duration_seconds: 900 },
          {} as any
        )
      ])
        expect(result).toMatchObject({
          error: expect.stringMatching(/resolve_temporal_reference.*YYYY-MM-DD/)
        })
    }
    expect(editWorkout).toHaveBeenCalledTimes(1)
    expect(create).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('accepts unchanged local tags regardless of order or imported tags', async () => {
  getById.mockResolvedValue({ id: 'run', tags: ['rain', 'trail', 'icu:race'] })
  const result = await tools.update_workout_tags.execute!(
    { workout_id: 'run', current_local_tags: ['trail', 'rain'], clear_local: true },
    {} as any
  )
  expect(result).toMatchObject({ success: true, workout: { tags: ['icu:race'] } })
})
it('refuses stale note replacements and destructive tag edits after approval', async () => {
  getById.mockResolvedValue({ id: 'run', notes: 'Pain', tags: ['rain', 'icu:race'] })
  const replace = () =>
    tools.update_workout_notes.execute!(
      { workout_id: 'run', notes: 'New', current_notes: 'Old', mode: 'REPLACE' },
      {} as any
    )
  const results = [await replace()]
  for (const fields of [{ clear_local: true }, { set_local_tags: ['trail'] }]) {
    const result = await tools.update_workout_tags.execute!(
      { workout_id: 'run', current_local_tags: ['tempo'], ...fields },
      {} as any
    )
    expect(result).toMatchObject({ error: expect.stringMatching(/read.*ask/i) })
  }
  getById.mockResolvedValue(null)
  planned.mockResolvedValue({ description: 'Pain' })
  results.push(await replace())
  for (const result of results)
    expect(result).toMatchObject({ error: expect.stringMatching(/read.*ask/i) })
  expect(savePlan).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
})

it('returns the saved load after calculation for a manual run', async () => {
  create.mockImplementation(async (data) => ({ ...data, id: 'run' }))
  getById.mockResolvedValue({ id: 'run', tss: 36, tssEstimate: 36 })
  expect(
    await tools.create_manual_workout.execute!(
      { date: '2026-01-03', title: 'Run', duration_seconds: 1800 },
      {} as any
    )
  ).toMatchObject({ workout: { tss: 36 } })
})

it('names the unit of the existing duration field', async () => {
  search.mockResolvedValueOnce([{ id: 'run', date: new Date('2026-01-01'), durationSec: 1800 }])
  expect(await tools.get_recent_workouts.execute!({}, {} as any)).toMatchObject({
    workouts: [{ duration: 1800, duration_unit: 'seconds' }]
  })
})

it.each([
  ['Hills\n', 'Hills'],
  ['Easy\r\nHills', 'Easy\nHills'],
  [' ', '']
])(
  'accepts equivalent notes and guards the exact stored text %j',
  async (stored, current_notes) => {
    const args = { workout_id: 'run', mode: 'REPLACE' as const, current_notes, notes: 'New note' }
    getById.mockResolvedValueOnce({ notes: stored })
    expect(await tools.update_workout_notes.execute!(args, {} as any)).toMatchObject({
      success: true
    })
    expect(update).toHaveBeenCalledWith('run', expect.objectContaining({ notes: 'New note' }), {
      notes: stored
    })
    getById.mockResolvedValueOnce(null)
    planned.mockResolvedValueOnce({ description: stored })
    expect(await tools.update_workout_notes.execute!(args, {} as any)).toMatchObject({
      success: true
    })
    expect(savePlan).toHaveBeenCalledWith(
      'runner',
      'run',
      { description: 'New note' },
      expect.objectContaining({ expectedDescription: stored })
    )
  }
)
