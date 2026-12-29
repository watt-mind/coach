import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../server/utils/db'
import { buildWorkoutSummary, generateStructuredAnalysis } from '../../../server/utils/gemini'
import { sportSettingsRepository } from '../../../server/utils/repositories/sportSettingsRepository'
import { workoutRepository } from '../../../server/utils/repositories/workoutRepository'

import { runGenerateAdHocWorkout } from '../../../trigger/generate-ad-hoc-workout'

const h = vi.hoisted(() => ({
  enqueue: vi.fn(),
  create: vi.fn(),
  find: vi.fn(),
  dispatched: vi.fn(),
  refresh: vi.fn(),
  upload: vi.fn(),
  time: '05:00' as string | ((date: Date) => string)
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { log: vi.fn(), warn: vi.fn() },
  task: (config: unknown) => config
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: vi.fn().mockResolvedValue({ type: 'Ride', durationMinutes: 60 }),
  buildWorkoutSummary: vi.fn()
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    calendarNote: { findMany: vi.fn(async () => []) },
    report: { findFirst: vi.fn() },
    goal: { findMany: vi.fn().mockResolvedValue([]) },
    trainingAvailability: { findFirst: vi.fn() },
    plannedWorkout: { create: h.create, findUnique: h.find, findMany: vi.fn(async () => []) },
    workoutStructureGenerationRun: { findFirst: h.dispatched }
  }
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn().mockResolvedValue([]) }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getByDate: vi.fn() }
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(), getDefault: vi.fn() }
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getStartOfDaysAgoUTC: vi.fn(),
  formatUserDate: (date: Date, _timezone: string, format?: string) => {
    if (format !== 'HH:mm') return '2027-01-04'
    return typeof h.time === 'string' ? h.time : h.time(date)
  },
  daysUntilStoredDay: vi.fn()
}))
vi.mock('../../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: h.enqueue
}))
vi.mock('../../../server/utils/intervals-sync', () => ({
  autoUploadPlannedWorkoutToIntervalsIfEnabled: h.upload
}))
vi.mock('../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: h.refresh
}))
vi.mock('../../../server/utils/task-registry', () => ({ registerTaskHandler: vi.fn() }))

const run = () => runGenerateAdHocWorkout({ userId: 'user-1', date: new Date() })

describe('ad-hoc workout structure allowance (CW-1150)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.time = '05:00'
    h.create.mockResolvedValue({ id: 'pw-1' })
    h.enqueue.mockResolvedValue({ status: 'queued', runId: 'run-1' })
  })

  it('creates an easier workout on a day that a note marks as injured', async () => {
    const rule = 'The calendar marks the athlete as sick or injured today'
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValueOnce([
      { category: 'INJURED', title: 'Knee', startDate: new Date('2027-01-04') }
    ] as never)

    await expect(run()).resolves.toMatchObject({ success: true })
    expect(h.create).toHaveBeenCalledOnce()
    const prompt = vi.mocked(generateStructuredAnalysis).mock.lastCall![0]
    expect(prompt).toContain('- INJURED, 2027-01-04: Knee')
    expect(prompt).toContain(rule)

    await run()
    expect(vi.mocked(generateStructuredAnalysis).mock.lastCall![0]).not.toContain(rule)
  })

  it("saves the workout at the athlete's default start time", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      defaultWorkoutStartTime: '06:15'
    } as any)
    await run()
    expect(h.create.mock.calls[0]![0].data.startTime).toBe('06:15')
  })

  it.each([
    ['18:02', '18:05'],
    ['23:30', null]
  ])('does not schedule a workout asked for at %s in the past (CW-1521)', async (time, start) => {
    h.time = time
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      defaultWorkoutStartTime: '07:00'
    } as any)
    await run()
    expect(h.create.mock.calls[0]![0].data.startTime).toBe(start)
  })

  it('starts no workout before the time at which it is saved (CW-1521)', async () => {
    h.time = (date) => date.toISOString().slice(11, 16)
    vi.useFakeTimers({ now: new Date('2027-01-04T10:40:00Z'), toFake: ['Date'] })
    try {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        defaultWorkoutStartTime: '07:00'
      } as any)
      await runGenerateAdHocWorkout({ userId: 'user-1', date: '2027-01-04T10:00:00Z' })
      expect(h.create.mock.calls[0]![0].data.startTime).toBe('10:40')
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts next to a workout that is already at the default time (CW-1521)', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      defaultWorkoutStartTime: '18:00'
    } as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([
      { date: new Date('2027-01-04T00:00:00Z'), startTime: '18:00', durationSec: 3600 }
    ] as any)
    await run()
    expect(h.create.mock.calls[0]![0].data.startTime).toBe('19:00')
  })

  it('plans with the threshold of the sport (CW-1423)', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ ftp: 200 } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValueOnce({
      ftp: 300
    } as any)
    await run()
    expect(vi.mocked(generateStructuredAnalysis).mock.lastCall![0]).toContain('FTP 300W')
  })

  it('names the kind, number and unit of a goal (CW-1428)', async () => {
    vi.mocked(prisma.goal.findMany).mockResolvedValueOnce([
      { title: 'Routine', type: 'CONSISTENCY', metric: 'Hours', targetValue: 6 }
    ] as any)
    await run()
    expect(vi.mocked(generateStructuredAnalysis).mock.lastCall![0]).toContain(
      '- Routine (CONSISTENCY) | Weekly commitment: 6 hours of training.'
    )
  })

  it('marks withdrawn sleep unknown in the workout request', async () => {
    const { wellnessRepository } =
      await import('../../../server/utils/repositories/wellnessRepository')
    vi.mocked(wellnessRepository.getByDate).mockResolvedValueOnce({
      sleepHours: 0,
      sleepSecs: 0
    } as any)
    await run()
    expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]).toContain('Sleep: Unknown.')
  })

  it('refreshes the stored day targets of the new workout (CW-1277)', async () => {
    const date = new Date('2027-01-04T00:00:00Z')
    h.create.mockResolvedValueOnce({ id: 'pw-1', date })
    await run()
    expect(h.refresh).toHaveBeenCalledWith('user-1', [date], 'GenerateAdHocWorkout')
  })

  it("gives the AI the athlete's name (CW-764)", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      name: 'Alex Example',
      nickname: 'Lex'
    } as any)
    await run()
    const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
    expect(prompt).toContain('- Name: Alex Example\n- Nickname: Lex\n')
    expect(vi.mocked(prisma.user.findUnique).mock.calls[0]![0].select).toMatchObject({
      name: true,
      nickname: true
    })
  })

  it('dates recent workouts in the timezone of the athlete (CW-1361)', async () => {
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([{ id: 'w-1' }] as any)
    await run()
    expect(vi.mocked(buildWorkoutSummary).mock.calls[0]![1]).toBe('UTC')
  })

  it('reserves a unit when it queues the structure run', async () => {
    await expect(run()).resolves.toMatchObject({ structure_generation: 'queued' })
    expect(h.enqueue).toHaveBeenCalledWith(expect.objectContaining({ quotaCheckedAtEnqueue: true }))
  })

  it('keeps the workout and does not fail the task when no allowance is left', async () => {
    h.enqueue.mockRejectedValue(Object.assign(new Error('Quota exceeded'), { quotaExceeded: true }))
    await expect(run()).resolves.toMatchObject({
      success: true,
      plannedWorkoutId: 'pw-1',
      structure_generation: 'failed',
      structure_error: 'Quota exceeded'
    })
    expect(h.create).toHaveBeenCalledTimes(1)
  })
})

describe('ad-hoc workout retries (CW-849)', () => {
  const rows = new Map<string, any>()
  const payload = { userId: 'user-1', date: '2027-01-04T08:00:00Z' }
  const attempt = async (runId: string) => {
    const result = await runGenerateAdHocWorkout(payload, { runId })
    if (!('plannedWorkoutId' in result)) throw new Error('No workout was saved')
    return result
  }

  beforeEach(() => {
    vi.clearAllMocks()
    rows.clear()
    h.find.mockImplementation(async ({ where }) => rows.get(where.id) ?? null)
    h.create.mockImplementation(async ({ data }) => {
      const id = data.id ?? `pw-${rows.size}`
      if (rows.has(id)) throw new Error('Unique constraint failed')
      rows.set(id, { ...data, id })
      return rows.get(id)
    })
    h.enqueue.mockResolvedValue({ status: 'queued', runId: 'structure-run' })
    h.dispatched.mockResolvedValue(null)
  })

  it('reuses the saved workout without generating or uploading again', async () => {
    h.enqueue.mockRejectedValueOnce(new Error('interrupted'))
    await expect(attempt('run-a')).rejects.toThrow('interrupted')

    const retry = await attempt('run-a')

    expect(retry).toMatchObject({ success: true, structure_generation: 'queued' })
    expect(rows.size).toBe(1)
    expect(retry.plannedWorkoutId).toBe([...rows.keys()][0])
    expect(h.upload).toHaveBeenCalledTimes(1)
  })

  it('does not replace a structure run that was already dispatched', async () => {
    await attempt('run-a')
    h.dispatched.mockResolvedValue({ triggerRunId: 'structure-run' })

    await expect(attempt('run-a')).resolves.toMatchObject({ run_id: 'structure-run' })
    expect(h.enqueue).toHaveBeenCalledTimes(1)
  })

  it('keeps the workout when the upload throws', async () => {
    h.upload.mockRejectedValueOnce(new Error('lookup failed'))

    await expect(attempt('run-a')).resolves.toMatchObject({ success: true })
    expect(rows.size).toBe(1)
  })

  it('saves one workout for overlapping attempts and one per separate request', async () => {
    const [first, second] = await Promise.all([attempt('run-a'), attempt('run-a')])
    expect(second.plannedWorkoutId).toBe(first.plannedWorkoutId)
    expect(h.upload).toHaveBeenCalledTimes(1)

    await attempt('run-b')
    expect(rows.size).toBe(2)
  })
})

describe('the sport of an ad-hoc workout', () => {
  const request = (type: string) =>
    runGenerateAdHocWorkout({ userId: 'user-1', date: new Date(), preferences: { type } })
  const answer = (type: string) => ({ type, durationMinutes: 45 }) as any
  const prompt = () => vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string

  beforeEach(() => {
    vi.clearAllMocks()
    h.create.mockResolvedValue({ id: 'pw-1' })
    h.enqueue.mockResolvedValue({ status: 'queued', runId: 'run-1' })
    vi.mocked(generateStructuredAnalysis).mockReset()
    vi.mocked(sportSettingsRepository.getForActivityType).mockReset()
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ ftp: 250 } as any)
  })

  it.each(['Swim', 'WeightTraining'])('asks for and saves %s', async (type) => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue(answer(type))

    await request(type)

    const schema = vi.mocked(generateStructuredAnalysis).mock.calls[0]![1] as any
    expect(schema.properties.type.enum).toEqual([type])
    expect(h.create.mock.calls[0]![0].data.type).toBe(type)
  })

  it('asks again when the answer is for another sport', async () => {
    vi.mocked(generateStructuredAnalysis)
      .mockResolvedValueOnce(answer('Ride'))
      .mockResolvedValueOnce(answer('Swim'))

    await request('Swim')

    expect(h.create.mock.calls[0]![0].data.type).toBe('Swim')
  })

  it('saves nothing when the sport stays wrong', async () => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue(answer('Ride'))

    await expect(request('Swim')).rejects.toThrow('Swim')

    expect(generateStructuredAnalysis).toHaveBeenCalledTimes(2)
    expect(h.create).not.toHaveBeenCalled()
  })

  it('plans a run by its own thresholds, not by the cycling FTP', async () => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue(answer('Run'))
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      isDefault: false,
      types: ['Run'],
      lthr: 168,
      thresholdPace: 4,
      paceZones: [{ name: 'Z2', min: 2.5, max: 3.125 }],
      powerZones: [{ name: 'Z2', min: 140, max: 190 }]
    } as any)

    await request('Run')

    expect(prompt()).toContain('no threshold power for Run')
    expect(prompt()).not.toMatch(/250\s*W|140-190/)
    expect(prompt()).toContain('**Reference Threshold Pace:** 4:10/km')
    expect(prompt()).toContain('- Z2: 6:40/km to 5:20/km')
    expect(prompt()).toContain('**Reference LTHR:** 168 bpm')
  })
})

it("writes the headings of the description in the athlete's language", async () => {
  vi.clearAllMocks()
  vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ language: 'Japanese' } as never)
  vi.mocked(generateStructuredAnalysis).mockResolvedValueOnce({
    type: 'Ride',
    durationMinutes: 60,
    objective: 'o',
    executionCues: ['c'],
    reasoningText: 'r'
  })
  h.create.mockResolvedValue({ id: 'pw-1' })
  h.enqueue.mockResolvedValue({ status: 'queued', runId: 'run-1' })

  await run()

  expect(h.create.mock.calls[0]![0].data.description).toContain(
    '目的: o\n実行のポイント: c\n\n理由: r'
  )
  expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]).toContain('in Japanese')
})
