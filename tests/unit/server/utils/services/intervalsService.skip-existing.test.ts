import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import {
  fetchIntervalsAthleteProfile,
  normalizeIntervalsPlannedWorkout,
  fetchIntervalsEvent,
  fetchIntervalsPlannedWorkouts,
  normalizeIntervalsCalendarNote
} from '../../../../../server/utils/intervals'
import { IntervalsService } from '../../../../../server/utils/services/intervalsService'

import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { calendarNoteRepository } from '../../../../../server/utils/repositories/calendarNoteRepository'
import { eventRepository } from '../../../../../server/utils/repositories/eventRepository'
import {
  adaptStructuredWorkout,
  isCanonicalStructuredWorkout
} from '../../../../../shared/structured-workout-contract'
import { persistIntervalsPlannedWorkoutImport } from '../../../../../server/utils/canonical-planned-workout-write'

vi.mock('../../../../../server/utils/race-day-sessions', () => ({
  clearNewRaceDays: vi.fn(async () => ({ dates: [], queuedRemovals: 0 }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    plannedWorkout: {
      fields: {},
      findUnique: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      upsert: vi.fn()
    },
    syncQueue: { findMany: vi.fn(async () => []), updateMany: vi.fn() },
    calendarNote: { findMany: vi.fn() },
    event: { findMany: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn(), findFirst: vi.fn() },
    goal: { findMany: vi.fn(async () => []) },
    user: { findUnique: vi.fn(), update: vi.fn() },
    workout: {
      findUnique: vi.fn(),
      update: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      delete: vi.fn()
    },
    workoutStream: { upsert: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/intervals', async (importOriginal) => ({
  normalizeIntervalsSportType: (
    await importOriginal<typeof import('../../../../../server/utils/intervals')>()
  ).normalizeIntervalsSportType,
  fetchIntervalsAthleteProfile: vi.fn(),
  fetchIntervalsWorkouts: vi.fn(),
  fetchIntervalsActivity: vi.fn(),
  fetchIntervalsWellness: vi.fn(),
  fetchIntervalsEvent: vi.fn(),
  fetchIntervalsPlannedWorkouts: vi.fn(),
  normalizeIntervalsWorkout: vi.fn((activity: any, userId: string) => ({
    userId,
    externalId: String(activity.id),
    source: 'intervals',
    date: new Date(activity.start_date || activity.start_date_local || '2026-01-01T00:00:00Z'),
    title: activity.name || 'Workout',
    type: activity.type || 'Other',
    durationSec: activity.moving_time || 0
  })),
  normalizeIntervalsWellness: vi.fn(),
  normalizeIntervalsPlannedWorkout: vi.fn(),
  normalizeIntervalsCalendarNote: vi.fn(),
  fetchIntervalsActivityStreams: vi.fn(),
  fetchIntervalsAthlete: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    upsert: vi.fn(),
    getByExternalId: vi.fn(),
    update: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getByUserId: vi.fn(async () => []),
    upsertSettings: vi.fn(),
    getForActivityType: vi.fn().mockResolvedValue({ paceZones: [{ min: 0, max: 1 }] })
  }
}))

vi.mock('../../../../../server/utils/repositories/calendarNoteRepository', () => ({
  calendarNoteRepository: {
    upsert: vi.fn(),
    deleteExternal: vi.fn(),
    findDeletedExternalIds: vi.fn(async () => new Set())
  }
}))

vi.mock('../../../../../server/utils/normalize-tss', () => ({
  normalizeTSS: vi.fn().mockResolvedValue({ tss: null })
}))

vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn()
}))

vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getEndOfDayUTC: vi.fn((_: string, d: Date) => d),
  getStartOfDayUTC: vi.fn(
    (_: string, d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  )
}))

vi.mock('../../../../../server/utils/services/wellness-analysis', () => ({
  triggerReadinessCheckIfNeeded: vi.fn()
}))

vi.mock('../../../../../server/utils/trigger-workout-deduplication', () => ({
  triggerWorkoutDeduplicationIfEnabled: vi.fn().mockResolvedValue(true)
}))

vi.mock('../../../../../trigger/deduplicate-workouts', () => ({
  deduplicateWorkoutsTask: {
    trigger: vi.fn().mockResolvedValue(undefined)
  }
}))

vi.mock('../../../../../trigger/queues', () => ({
  userIngestionQueue: {
    trigger: vi.fn().mockResolvedValue(undefined)
  }
}))

vi.mock('../../../../../server/utils/intervals-stream-queue', () => ({
  enqueueIntervalsStreamSync: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../../../server/utils/canonical-planned-workout-write', () => ({
  persistIntervalsPlannedWorkoutImport: vi.fn()
}))
vi.mock('../../../../../server/utils/repositories/eventRepository', () => ({
  eventRepository: { upsertExternal: vi.fn() },
  isUnpublishedEvent: (event: any) => ['PENDING', 'FAILED'].includes(event.syncStatus)
}))
vi.mock('../../../../../server/utils/task-runtime', () => ({
  yieldTaskHeartbeat: vi.fn()
}))

describe('calendar reconciliation with skipExisting', () => {
  const userId = 'user-1'
  const start = new Date('2026-01-01T00:00:00Z')
  const end = new Date('2026-01-31T23:59:59Z')

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation(async (run: any) => run(prisma))
    // Gone from Intervals.icu, not just moved.
    vi.mocked(fetchIntervalsEvent).mockResolvedValue(null)
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({ settings: {} } as any)
    vi.mocked(normalizeIntervalsCalendarNote).mockImplementation(
      (item: any) =>
        ({
          externalId: String(item.id)
        }) as any
    )
    vi.mocked(normalizeIntervalsPlannedWorkout).mockImplementation(
      (item: any) =>
        ({
          externalId: String(item.id),
          title: item.name
        }) as any
    )
  })

  it.each(['sync', 'webhook'])('imports what an athlete called Weekly by %s', async (path) => {
    const remote = [
      { id: 1, name: 'Weekly', category: 'WORKOUT', type: 'Run' },
      { id: 2, name: 'Weekly', category: 'NOTE' },
      { id: 3, name: 'Weekly', category: 'NOTE', for_week: true },
      { id: 4, name: 'Weekly', category: 'TARGET' }
    ]
    vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue(remote as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])

    if (path === 'sync') await IntervalsService.syncPlannedWorkouts(userId, start, end)
    else await IntervalsService.processWebhookEvent(userId, 'CALENDAR_UPDATED', { events: remote })

    const imported = vi.mocked(persistIntervalsPlannedWorkoutImport).mock.calls
    expect(imported.map(([, { normalizedPlanned }]) => normalizedPlanned.externalId)).toEqual(['1'])
    const notes = vi.mocked(calendarNoteRepository.upsert).mock.calls
    expect(notes.map((call) => call[2])).toEqual(['2'])
  })

  it('reuses sport settings until a refresh can change them for any sport', async () => {
    const remote = Array.from({ length: 100 }, (_, id) => ({
      id: id + 1,
      name: 'Training',
      category: 'WORKOUT',
      type: id === 50 ? 'Ride' : 'Run'
    }))
    vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue(remote as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    let refreshed = false
    vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce({ settings: {} } as any)
    vi.mocked(fetchIntervalsAthleteProfile).mockResolvedValueOnce({
      sportSettings: [{ externalId: 'ride', types: ['Ride'], powerZones: [{ min: 0, max: 250 }] }]
    } as any)
    vi.mocked(sportSettingsRepository.upsertSettings).mockImplementationOnce(async () => {
      refreshed = true
      return [] as any
    })
    vi.mocked(sportSettingsRepository.getForActivityType).mockImplementation(
      async () =>
        ({
          paceZones: [{ min: 0, max: refreshed ? 5 : 4 }],
          powerZones: refreshed ? [{ min: 0, max: 250 }] : []
        }) as any
    )
    await IntervalsService.syncPlannedWorkouts(userId, start, end)
    const zones = vi.mocked(normalizeIntervalsPlannedWorkout).mock.calls.map((call) => call[2])
    expect(zones.map((z) => z?.pace?.ranges[0]?.max)).toEqual(
      remote.map((_, i) => (i < 50 ? 4 : 5))
    )
    expect(fetchIntervalsAthleteProfile).toHaveBeenCalledTimes(1)
    expect(sportSettingsRepository.getForActivityType).toHaveBeenCalledTimes(4)
  })

  it('hands on local exercises in the form in which they are stored', async () => {
    const exercises = [{ name: 'Squat', sets: 3 }]
    vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue([
      { id: 1, name: 'Gym', category: 'WORKOUT', type: 'WeightTraining' }
    ] as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { externalId: '1', structuredWorkout: { exercises, coachInstructions: 'Slow' } }
    ] as any)
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])

    await IntervalsService.syncPlannedWorkouts(userId, start, end)

    const [, { normalizedPlanned }] = vi.mocked(persistIntervalsPlannedWorkoutImport).mock.calls[0]!
    expect(normalizedPlanned.structuredWorkout).toMatchObject({
      exercises,
      coachInstructions: 'Slow'
    })
    expect(isCanonicalStructuredWorkout(normalizedPlanned.structuredWorkout)).toBe(true)
  })

  it.each([
    ['says the same', '- **Squat**\n  - 2 sets x 8 reps @ 60kg\n\n[CoachWatts]', true],
    ['was changed', '- **Squat**\n  - 5 sets x 5 reps @ 80kg', false]
  ])(
    'keeps blocks and videos of a gym session if its text %s',
    async (_name, description, kept) => {
      const actual = await vi.importActual<typeof import('../../../../../server/utils/intervals')>(
        '../../../../../server/utils/intervals'
      )
      vi.mocked(normalizeIntervalsPlannedWorkout).mockImplementation(
        actual.normalizeIntervalsPlannedWorkout
      )
      const setRow = { value: '8', loadValue: '60kg' }
      const structuredWorkout = adaptStructuredWorkout(
        {
          steps: [],
          exercises: [{ name: 'Squat', sets: 2, reps: '8', weight: '60kg', videoUrl: 'video' }],
          blocks: [{ steps: [{ name: 'Squat', setRows: [setRow, setRow] }] }]
        },
        { source: 'AI_GENERATION' }
      )
      vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue([
        { id: 1, name: 'Gym', category: 'WORKOUT', type: 'WeightTraining', description }
      ] as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        { externalId: '1', structuredWorkout }
      ] as any)
      vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
      vi.mocked(prisma.event.findMany).mockResolvedValue([])

      await IntervalsService.syncPlannedWorkouts(userId, start, end)

      const [, { normalizedPlanned }] = vi.mocked(persistIntervalsPlannedWorkoutImport).mock
        .calls[0]!
      if (kept) expect(normalizedPlanned.structuredWorkout).toEqual(structuredWorkout)
      else expect(normalizedPlanned.structuredWorkout.exercises[0].sets).toBe(5)
    }
  )

  it('stops asking about missing races when Intervals.icu does not answer', async () => {
    const ids = Array.from({ length: 10 }, (_, index) => ({ externalId: String(200 + index) }))
    vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(ids as any)
      .mockResolvedValue([])
    vi.mocked(prisma.syncQueue.findMany).mockResolvedValue([])
    vi.mocked(fetchIntervalsEvent).mockRejectedValue(new Error('Intervals API error: 503'))

    await IntervalsService.syncPlannedWorkouts(userId, start, end)

    expect(fetchIntervalsEvent).toHaveBeenCalledTimes(3)
    expect(prisma.event.deleteMany).not.toHaveBeenCalled()
  })

  it.each([
    ['Triathlon', 'Other', 'Triathlon'],
    ['Triathlon', 'Run', 'Run'],
    ['Run', 'Other', 'Other']
  ])('imports a saved %s that Intervals.icu has as %s as %s', async (saved, remote, imported) => {
    const updatedAt = new Date('2026-01-01')
    vi.mocked(prisma.event.findUnique).mockResolvedValue({ updatedAt, type: saved } as any)
    vi.mocked(prisma.event.findMany).mockResolvedValue([{ externalId: '104', updatedAt }] as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
    vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue([
      { id: 104, category: 'RACE_A', type: remote, start_date_local: '2026-01-10T09:00:00' }
    ] as any)

    await IntervalsService.syncPlannedWorkouts(userId, start, end)

    const data = vi.mocked(eventRepository.upsertExternal).mock.calls[0]?.[3]
    expect(data).toMatchObject({ type: imported })
  })

  it.each([
    { skipExisting: true, withNew: true },
    { skipExisting: true, withNew: false },
    { skipExisting: false, withNew: true },
    { skipExisting: false, withNew: false }
  ])(
    'preserves remote records and deletes only real orphans: %o',
    async ({ skipExisting, withNew }) => {
      const raceVersion = new Date('2026-01-01')
      vi.mocked(prisma.event.findUnique).mockResolvedValue({ updatedAt: raceVersion } as any)
      const remote = [
        { id: 101, type: 'Other' },
        { id: 102, type: 'Other' },
        { id: 103, category: 'NOTE' },
        { id: 104, category: 'RACE_A', type: 'Other', start_date_local: '2026-01-10T09:00:00' },
        ...(withNew ? [{ id: 105, category: 'NOTE' }] : [])
      ]
      vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue(remote as any)

      // Return skip-existing matches separately from reconciliation candidates.
      vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async (args: any) => {
        if (args.where.externalId) {
          return ['101', '102']
            .filter((id) => args.where.externalId.in.includes(id))
            .map((externalId) => ({ externalId })) as any
        }
        return [
          { externalId: '101', completed: false },
          { externalId: '102', completed: false },
          { externalId: '201', completed: false },
          { externalId: '301', completed: true },
          { externalId: 'ai-local', completed: false },
          { externalId: null, completed: false }
        ] as any
      }) as any)
      vi.mocked(prisma.calendarNote.findMany).mockImplementation(
        (async (args: any) =>
          (args.where.externalId
            ? [{ externalId: '103' }]
            : [
                { externalId: '103' },
                { externalId: '202' },
                { externalId: 'local-note' }
              ]) as any) as any
      )
      vi.mocked(prisma.event.findMany).mockImplementation(
        (async (args: any) =>
          (args.where.externalId
            ? [{ externalId: '104', updatedAt: raceVersion }]
            : [
                { externalId: '104' },
                { externalId: '203' },
                { externalId: 'local-race' }
              ]) as any) as any
      )

      const result = await IntervalsService.syncPlannedWorkouts(userId, start, end, {
        skipExisting
      })

      // Exercise the real deletePlannedWorkouts helper, including notes and events.
      const orphanIds = ['201', '202', '203']
      const published = [{ syncStatus: 'SYNCED' }, { syncStatus: null }]
      expect(prisma.plannedWorkout.deleteMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ userId, externalId: { in: orphanIds } })
      })
      expect(prisma.event.deleteMany).toHaveBeenCalledWith({
        where: { userId, source: 'intervals', externalId: { in: orphanIds }, OR: published }
      })
      expect(calendarNoteRepository.deleteExternal).toHaveBeenCalledWith(
        userId,
        'intervals',
        orphanIds
      )
      expect(prisma.plannedWorkout.deleteMany).toHaveBeenCalledTimes(
        1 + (skipExisting ? 0 : 1) + Number(withNew)
      )
      expect(prisma.event.deleteMany).toHaveBeenCalledTimes(
        1 + (skipExisting ? 0 : 1) + Number(withNew)
      )
      expect(persistIntervalsPlannedWorkoutImport).toHaveBeenCalledTimes(skipExisting ? 0 : 3)
      expect(eventRepository.upsertExternal).toHaveBeenCalledTimes(skipExisting ? 0 : 1)
      expect(calendarNoteRepository.upsert).toHaveBeenCalledTimes(
        (skipExisting ? 0 : 1) + Number(withNew)
      )
      if (withNew) {
        expect(calendarNoteRepository.upsert).toHaveBeenCalledWith(userId, 'intervals', '105', {
          externalId: '105'
        })
      }
      expect(result).toEqual({
        plannedWorkouts: skipExisting ? 0 : 3,
        events: skipExisting ? 0 : 1,
        notes: (skipExisting ? 0 : 1) + Number(withNew)
      })
      // Only what was there before the request can be missing from its answer.
      const updatedAt = { lt: expect.any(Date) }
      expect(prisma.plannedWorkout.findMany).toHaveBeenCalledWith({
        where: {
          userId,
          updatedAt,
          date: { gte: start, lte: end },
          OR: [{ syncStatus: 'SYNCED' }, { syncStatus: null }]
        },
        select: { externalId: true, completed: true }
      })
      expect(prisma.calendarNote.findMany).toHaveBeenCalledWith({
        where: { userId, updatedAt, startDate: { gte: start, lte: end }, source: 'intervals' },
        select: { externalId: true }
      })
      expect(prisma.event.findMany).toHaveBeenCalledWith({
        where: {
          userId,
          updatedAt,
          date: { gte: start, lte: end },
          source: 'intervals',
          OR: published
        },
        select: { externalId: true }
      })
    }
  )
})
