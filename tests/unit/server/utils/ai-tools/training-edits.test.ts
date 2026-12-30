import { getToolPartStatus } from '../../../../../app/utils/chat-message-state'
import { expect, it, vi, beforeEach } from 'vitest'
import { planningTools } from '../../../../../server/utils/ai-tools/planning'
import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'
const { stored, create, update, weekUpdate, generate, adjust } = vi.hoisted(() => ({
  stored: { id: 'ride', date: new Date('2027-01-03'), startTime: '08:00' },
  create: vi.fn(async (data) => ({ ...data, id: 'ride' })),
  update: vi.fn(async () => ({
    workout: { id: 'ride', date: new Date('2027-01-03'), startTime: '08:00' },
    syncStatus: 'LOCAL_ONLY'
  })),
  weekUpdate: vi.fn(async (id, fields) => ({
    id,
    ...fields,
    startDate: new Date('2027-01-04'),
    endDate: new Date('2027-01-10')
  })),
  generate: vi.fn(),
  adjust: vi.fn()
}))
const ledger = vi.hoisted(() => ({
  findUnique: vi.fn(async () => null),
  findMany: vi.fn(async () => []),
  upsert: vi.fn(),
  update: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    chatTurnToolExecution: ledger,
    chatTurnEvent: { create: vi.fn() },
    plannedWorkout: { findUnique: async () => null },
    workoutStructureGenerationRun: { findFirst: async () => null }
  }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    create,
    getById: async () => stored
  }
}))
vi.mock('../../../../../server/utils/repositories/trainingWeekRepository', () => ({
  trainingWeekRepository: {
    getById: async () => ({
      block: { plan: { userId: 'runner' } },
      tssTarget: 400,
      volumeTargetMinutes: 300
    }),
    update: weekUpdate
  }
}))
vi.mock('../../../../../server/utils/planned-workout-service', () => ({
  updatePlannedWorkoutForUser: update
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({
  checkQuota: vi.fn(),
  isQuotaExceededError: () => false
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: async () => false
}))
vi.mock('../../../../../server/utils/intervals-sync', () => ({
  autoUploadPlannedWorkoutToIntervalsIfEnabled: async () => ({ attempted: false })
}))
vi.mock(
  '../../../../../server/utils/planned-workout-structure-trigger',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    enqueuePlannedWorkoutStructureGeneration: generate,
    enqueuePlannedWorkoutStructureAdjustment: adjust
  })
)
const tools = planningTools('runner', 'America/Denver', { aiRequireToolApproval: true } as any)
const ride = {
  title: 'Tempo',
  date: '2027-01-03',
  type: 'Ride',
  duration_minutes: 45,
  time_of_day: '08:00',
  generate_structure: false
}
const seen = { workout_id: 'ride', current_date: ride.date, current_time_of_day: '08:00' }
beforeEach(() => vi.clearAllMocks())
it('rejects invalid start times on every route to the calendar', async () => {
  const time = '25:90'
  const results = [
    await tools.create_planned_workout.execute!({ ...ride, time_of_day: time }, {} as any),
    await tools.update_planned_workout.execute!({ ...seen, time_of_day: time }, {} as any),
    await tools.reschedule_planned_workout.execute!(
      { ...seen, new_time_of_day: time, new_date: ride.date },
      {} as any
    )
  ]
  expect(results.map(isWriteRefusal)).toEqual([true, true, true])
  expect(create).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
})

it('does not interpret a seen evening start as morning on approval', async () => {
  const result = await tools.reschedule_planned_workout.execute!(
    { ...seen, current_time_of_day: '8:00 PM', new_date: '2027-01-04' },
    {} as any
  )
  expect(isWriteRefusal(result)).toBe(true)
  expect(update).not.toHaveBeenCalled()
})

it.each([{ volume_target_minutes: 10081 }, { tss_target: 10001 }, { volume_target_minutes: 9000 }])(
  'keeps impossible weekly targets out of the plan %j',
  async (fields) => {
    const result = await tools.update_training_week.execute!(
      { week_id: 'week', ...fields },
      {} as any
    )
    expect(isWriteRefusal(result)).toBe(true)
    expect(weekUpdate).not.toHaveBeenCalled()
  }
)

it('reports a saved workout and failed generation separately to the approval handler', async () => {
  const { getToolResultError } = await import('../../../../../server/utils/chat/tool-execution')
  const { describeToolOutcome } = await import('../../../../../server/utils/chat/answer-texts')
  generate.mockResolvedValue({ status: 'failed', error: 'queue down' })
  const created = await tools.create_planned_workout.execute!(
    { ...ride, generate_structure: true },
    {} as any
  )
  const edited = await tools.update_planned_workout.execute!(
    { ...seen, duration_minutes: 40, generate_structure: true },
    {} as any
  )
  for (const result of [created, edited]) {
    expect(getToolResultError(result)).toBeNull()
    expect(getToolPartStatus({ state: 'result', result })).toBe('success')
    expect(result).toMatchObject({
      message: expect.stringMatching(/saved.*failed.*retry/i),
      retry_tool: 'generate_planned_workout_structure'
    })
    expect(result).toMatchObject({
      success: true,
      workout_id: 'ride',
      structure_generation: 'failed',
      workout_saved: true
    })
    expect(isWriteRefusal(result)).toBe(false)
    expect(describeToolOutcome('de', 'update_planned_workout', result)).toContain('gespeichert')
  }
  generate.mockResolvedValue({ status: 'queued', runId: 'retry' })
  adjust.mockResolvedValue({ status: 'queued', runId: 'adjust' })
  expect(
    await tools.generate_planned_workout_structure.execute!({ workout_id: 'ride' }, {} as any)
  ).toMatchObject({ run_id: 'retry' })
  expect(
    await tools.adjust_planned_workout.execute!(
      { workout_id: 'ride', instructions: 'Keep it easy' },
      {} as any
    )
  ).toMatchObject({ run_id: 'adjust' })
})

it('does not save a second ride when a call without a stored turn repeats after a queue failure', async () => {
  const { wrapChatToolsForExecution } =
    await import('../../../../../server/utils/chat/tool-execution')
  generate.mockResolvedValue({ status: 'failed', error: 'queue down' })
  const wrapped = wrapChatToolsForExecution({
    create_planned_workout: tools.create_planned_workout
  })
  const save = (toolCallId: string) =>
    wrapped.create_planned_workout!.execute!({ ...ride, generate_structure: true }, { toolCallId })
  const first = await save('one')
  expect(first).toMatchObject({ success: true, workout_saved: true })
  expect(await save('two')).toEqual(first)
  expect(create).toHaveBeenCalledTimes(1)
})

it('records the saved ride as completed when intervals cannot start', async () => {
  const { wrapChatToolsForExecution } =
    await import('../../../../../server/utils/chat/tool-execution')
  generate.mockResolvedValue({ status: 'failed', error: 'queue down' })
  const wrapped = wrapChatToolsForExecution({
    create_planned_workout: tools.create_planned_workout
  })
  await wrapped.create_planned_workout!.execute!(
    { ...ride, generate_structure: true },
    { toolCallId: 'one', context: { turnId: 'turn', lineageId: 'line' } }
  )
  expect(ledger.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        status: 'COMPLETED',
        result: expect.objectContaining({ workout_id: 'ride', structure_generation: 'failed' })
      })
    })
  )
})
it('reports failure when a standalone interval job never started', async () => {
  generate.mockResolvedValue({ status: 'failed', error: 'queue down' })
  adjust.mockResolvedValue({ status: 'failed', error: 'queue down' })
  for (const result of [
    await tools.generate_planned_workout_structure.execute!({ workout_id: 'ride' }, {} as any),
    await tools.adjust_planned_workout.execute!(
      { workout_id: 'ride', instructions: 'Easier' },
      {} as any
    )
  ]) {
    expect(result).toMatchObject({ success: false })
    expect(getToolPartStatus({ state: 'result', result })).toBe('error')
  }
})

it('allows the exact stored time or an empty observation for unreadable legacy times', async () => {
  try {
    for (const [raw, current_time_of_day] of [
      ['7am', '7am'],
      ['unknown', '']
    ] as const) {
      stored.startTime = raw
      await tools.reschedule_planned_workout.execute!(
        { ...seen, current_time_of_day, new_date: '2027-01-04' },
        {} as any
      )
    }
    expect(update).toHaveBeenCalledTimes(2)
    expect(
      await tools.reschedule_planned_workout.execute!(
        { ...seen, current_time_of_day: 'wrong', new_date: '2027-01-04' },
        {} as any
      )
    ).toMatchObject({ error: expect.stringContaining('current_time_of_day') })
  } finally {
    stored.startTime = '08:00'
  }
})

it.each([
  ['7am', '07:00'],
  ['7.30 PM', '19:30'],
  ['7 p.m.', '19:00'],
  ['19h', '19:00'],
  ['19h30', '19:30'],
  ['7.30', '07:30'],
  ['noon', '12:00']
])('normalizes %s before approval', (raw, time) => {
  for (const [tool, base, key] of [
    [tools.create_planned_workout, ride, 'time_of_day'],
    [tools.update_planned_workout, seen, 'time_of_day'],
    [tools.reschedule_planned_workout, { ...seen, new_date: ride.date }, 'new_time_of_day']
  ] as const) {
    const schema = tool.inputSchema as any
    expect(schema.parse({ ...base, [key]: raw })[key]).toBe(time)
    expect(schema.safeParse({ ...base, [key]: '25h60' }).success).toBe(false)
  }
})

it('offers a separate load target if proportional scaling exceeds the limit', async () => {
  expect(
    await tools.update_training_week.execute!(
      { week_id: 'week', volume_target_minutes: 9000 },
      {} as any
    )
  ).toMatchObject({ error: expect.stringMatching(/10,000.*tss_target/) })
})
