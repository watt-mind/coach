import { beforeEach, describe, expect, it, vi } from 'vitest'
import { weekGenerationTools } from '../../../../../server/utils/ai-tools/week-generation'
import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'

const state = vi.hoisted(() => ({
  weeks: [] as any[],
  stepRuns: [] as any[],
  logged: 0,
  runs: [] as any[]
}))
const { dispatchTask, checkQuota, listActiveTaskRuns } = vi.hoisted(() => ({
  dispatchTask: vi.fn(async (..._args: any[]) => ({ id: 'redis:run-1' })),
  checkQuota: vi.fn(async (..._args: any[]) => ({})),
  listActiveTaskRuns: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    trainingWeek: { findMany: async () => state.weeks },
    plannedWorkout: { findMany: async () => [{ id: 'kept-1' }] },
    llmUsage: { count: async () => state.logged },
    workoutStructureGenerationRun: { findMany: async () => state.stepRuns }
  }
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({
  checkQuota,
  isQuotaExceededError: (error: any) => error?.quotaExceeded === true
}))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../../server/utils/task-dispatcher', async (importOriginal) => ({
  getTaskRunOutcome: (await importOriginal<any>()).getTaskRunOutcome,
  dispatchTask,
  listActiveTaskRuns,
  listTaskRunsForUser: async () => state.runs,
  getTaskRun: async (id: string) => state.runs.find((run) => run.id === id) ?? null,
  wasTaskRunCanceled: async (id: string) => id === 'redis:cancelled'
}))

const next = { start_date: '2026-01-12', end_date: '2026-01-18' }
const planWeek = (id: string, start: string, end: string) => ({
  id,
  blockId: 'block-1',
  startDate: new Date(start),
  endDate: new Date(end),
  block: { trainingPlanId: 'plan-1' }
})
const activeRuns = (byTask: Record<string, any[]>) =>
  listActiveTaskRuns.mockImplementation(async (task: string) => byTask[task] ?? [])
const run = (values: object) => ({
  id: 'redis:run-1',
  taskIdentifier: 'generate-weekly-plan',
  status: 'EXECUTING',
  startedAt: '2026-01-07T10:00:00.000Z',
  tags: ['user:user-1', 'days:2026-01-12..2026-01-18'],
  ...values
})

const generate = async (args: any, toolCallId = 'call-1') => {
  const { generate_training_week } = weekGenerationTools('user-1', 'UTC') as any
  const options = { toolCallId, messages: [], context: {} }
  const asks = await generate_training_week.needsApproval(args, options)
  return { asks, run: () => generate_training_week.execute(args, options) }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ now: new Date('2026-01-07T10:00:00Z'), toFake: ['Date'] })
  Object.assign(state, { weeks: [], stepRuns: [], logged: 0, runs: [] })
  checkQuota.mockImplementation(async () => ({}))
  dispatchTask.mockImplementation(async () => ({ id: 'redis:run-1' }))
  activeRuns({})
})

describe('generate_training_week', () => {
  it('asks the athlete, then starts the job for the week of the plan', async () => {
    state.weeks = [planWeek('week-3', '2026-01-12T06:00:00Z', '2026-01-18T06:00:00Z')]
    const call = await generate({ ...next, instructions: ' only free on Tuesday evening ' })
    expect(call.asks).toBe(true)
    expect(dispatchTask).not.toHaveBeenCalled()

    const result = await call.run()
    expect(result).toMatchObject({ success: true, status: 'generating', run_id: 'redis:run-1' })
    expect(result.message).toContain('not finished yet')
    expect(dispatchTask).toHaveBeenCalledOnce()
    const [task, payload, options] = dispatchTask.mock.calls[0]!
    expect(task).toBe('generate-weekly-plan')
    expect(payload).toMatchObject({
      userId: 'user-1',
      trainingWeekId: 'week-3',
      planId: 'plan-1',
      preview: false,
      anchorWorkoutIds: ['kept-1'],
      userInstructions: 'only free on Tuesday evening',
      requestedAt: '2026-01-07T10:00:00.000Z'
    })
    expect(options.tags).toEqual(['user:user-1', 'days:2026-01-12..2026-01-18'])
  })

  it('generates a calendar week without a plan', async () => {
    await (await generate(next)).run()
    const [, payload] = dispatchTask.mock.calls[0]!
    expect(payload).toMatchObject({ startDate: new Date('2026-01-12'), daysToPlan: 7 })
    expect(payload.anchorWorkoutIds).toEqual(['kept-1'])
    expect(payload).not.toHaveProperty('trainingWeekId')
  })

  it('accepts a plan week that starts on another day than Monday', async () => {
    state.weeks = [planWeek('week-3', '2026-01-14', '2026-01-20')]
    await (await generate({ start_date: '2026-01-14', end_date: '2026-01-20' })).run()
    expect(dispatchTask.mock.calls[0]![1]).toMatchObject({ trainingWeekId: 'week-3' })
  })

  it.each([
    ['two weeks', { start_date: '2026-01-12', end_date: '2026-01-25' }, '2026-01-12 to 2026-01-18'],
    ['days from midweek', { start_date: '2026-01-14', end_date: '2026-01-20' }, '2026-01-12 to'],
    ['a week that is over', { start_date: '2025-12-29', end_date: '2026-01-04' }, 'is over'],
    ['no real date', { start_date: '2026-02-30', end_date: '2026-03-08' }, 'start_date']
  ])('refuses %s without asking the athlete', async (_name, args, error) => {
    const call = await generate(args)
    expect(call.asks).toBe(false)
    const result = await call.run()
    expect(result.error).toContain(error)
    expect(isWriteRefusal(result)).toBe(true)
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it.each<[string, Record<string, any[]>, any]>([
    ['the same week', { 'generate-weekly-plan': [run({})] }, next],
    [
      'overlapping days',
      { 'generate-weekly-plan': [run({ tags: ['days:2026-01-18..2026-01-24'] })] },
      next
    ],
    ['unknown days', { 'generate-weekly-plan': [run({ tags: ['user:user-1'] })] }, next],
    [
      'the rest of the current week',
      { 'adapt-training-plan': [run({ tags: [] })] },
      { start_date: '2026-01-05', end_date: '2026-01-11' }
    ],
    ['its block', { 'generate-training-block': [run({ tags: ['training-block:block-1'] })] }, next]
  ])('starts nothing while a job generates %s', async (_name, runs, args) => {
    state.weeks = [planWeek('week-3', args.start_date, args.end_date)]
    activeRuns(runs)
    const call = await generate(args)
    expect(call.asks).toBe(false)
    expect(await call.run()).toMatchObject({ success: false, already_running: true })
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it.each([
    ['another week', ['days:2026-01-19..2026-01-25']],
    ['a preview of a draft', ['days:2026-01-12..2026-01-18', 'week-preview']]
  ])('is not held up by a job for %s, which takes a unit of the allowance', async (_n, tags) => {
    activeRuns({ 'generate-weekly-plan': [run({ tags })] })
    expect(await (await generate(next)).run()).toMatchObject({ success: true })
    expect(checkQuota).toHaveBeenLastCalledWith('user-1', 'weekly_plan_generation', { reserved: 1 })

    state.logged = 1
    await (await generate(next)).run()
    expect(checkQuota).toHaveBeenLastCalledWith('user-1', 'weekly_plan_generation', { reserved: 0 })
  })

  it('checks again when the athlete approves', async () => {
    const call = await generate(next)
    activeRuns({ 'generate-weekly-plan': [run({})] })
    expect(await call.run()).toMatchObject({ success: false, already_running: true })
  })

  it('keeps a refused call refused, as the athlete was not asked', async () => {
    activeRuns({ 'generate-weekly-plan': [run({})] })
    const call = await generate(next)
    activeRuns({})
    expect(await call.run()).toMatchObject({ already_running: true })
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('tells that the allowance is used up, also when that happens before the approval', async () => {
    const usedUp = Object.assign(new Error('Quota'), {
      quotaExceeded: true,
      data: {
        limit: 2,
        window: '7 days',
        resetsAt: '2026-01-10T08:00:00.000Z',
        requiredTier: 'PRO'
      }
    })
    const refusal = {
      success: false,
      quota_exceeded: true,
      error:
        "The athlete's allowance for generated training weeks is used up (2 in 7 days). It refills on 2026-01-10. The PRO plan allows more. Nothing was changed."
    }
    const approved = await generate(next)
    expect(approved.asks).toBe(true)
    checkQuota.mockRejectedValue(usedUp)
    expect(await approved.run()).toEqual(refusal)

    const call = await generate(next)
    expect(call.asks).toBe(false)
    expect(await call.run()).toEqual(refusal)
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('reports a job that could not be started, or a check that failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    dispatchTask.mockRejectedValue(new Error('no queue'))
    expect(await (await generate(next)).run()).toMatchObject({
      success: false,
      error: expect.stringContaining('could not be started')
    })
    dispatchTask.mockClear()
    listActiveTaskRuns.mockRejectedValue(new Error('no queue'))
    expect(await (await generate(next)).run()).toMatchObject({ success: false })
    expect(dispatchTask).not.toHaveBeenCalled()
  })
})

describe('get_generation_status', () => {
  const read = async (args = {}) =>
    (await (weekGenerationTools('user-1', 'UTC').get_generation_status as any).execute(args))
      .generations

  it.each([
    [{ status: 'EXECUTING' }, { status: 'running' }],
    [{ status: 'FAILED' }, { status: 'failed' }],
    [
      { status: 'COMPLETED', output: { success: true, workoutCount: 4 } },
      { status: 'completed', workout_count: 4 }
    ],
    [
      { status: 'COMPLETED', output: { success: false, reason: 'QUOTA_EXCEEDED' } },
      { status: 'saved_nothing', reason: expect.stringContaining('allowance') }
    ]
  ])('tells how a week with %o ended', async (values, expected) => {
    state.runs = [run(values)]
    const week = { kind: 'week', start_date: '2026-01-12', end_date: '2026-01-18', ...expected }
    expect(await read({ run_ids: ['redis:run-1'] })).toEqual([expect.objectContaining(week)])
    expect(await read()).toEqual([expect.objectContaining(week)])
  })

  it('shows no run of another athlete', async () => {
    state.runs = [run({ tags: ['user:user-2'] })]
    expect(await read({ run_ids: ['redis:run-1', 'redis:cancelled'] })).toEqual([
      { id: 'redis:run-1', status: 'not_found' },
      { id: 'redis:cancelled', status: 'cancelled' }
    ])
  })

  it('tells the outcome of each queued step generation', async () => {
    const step = (id: string, status: string, createdAt = '2026-01-07T09:59:00Z') => ({
      id,
      status,
      triggerRunId: `job-${id}`,
      mode: 'generate',
      error: status === 'FAILED' ? 'No answer' : null,
      startedAt: null,
      createdAt: new Date(createdAt),
      plannedWorkout: { id: `w-${id}`, title: 'Ride', date: new Date('2026-01-12') }
    })
    state.stepRuns = [
      step('a', 'COMPLETED'),
      step('b', 'FAILED'),
      step('c', 'SUPERSEDED'),
      step('d', 'RUNNING'),
      step('e', 'PENDING', '2026-01-06T10:00:00Z')
    ]
    const jobs = await read({ run_ids: ['a', 'job-b', 'c', 'd', 'e'] })
    expect(jobs.map((job: any) => job.status)).toEqual([
      'completed',
      'failed',
      'superseded',
      'running',
      'failed'
    ])
    expect(jobs[1]).toMatchObject({ workout_title: 'Ride', reason: 'No answer' })
  })
})
