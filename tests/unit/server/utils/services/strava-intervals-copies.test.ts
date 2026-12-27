import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { fetchStravaActivities } from '../../../../../server/utils/strava'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { runIngestStrava } from '../../../../../server/utils/services/stravaService'

const h = vi.hoisted(() => ({ similar: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findUnique: vi.fn(async () => ({ id: 'i1', settings: {} })),
      update: vi.fn()
    },
    workout: {
      findMany: vi.fn(async ({ where }: any) => (where.source === 'intervals' ? h.similar() : []))
    }
  }
}))
vi.mock('../../../../../server/utils/integration-settings', () => ({
  shouldIngestActivities: () => true
}))
vi.mock('../../../../../server/utils/strava', () => {
  const run = {
    id: 7,
    start_date: '2026-06-01T08:04:00Z',
    moving_time: 240,
    type: 'Run',
    sport_type: 'Run'
  }
  return {
    fetchStravaActivities: vi.fn(async () => [run]),
    fetchStravaActivityDetails: vi.fn(async () => run),
    normalizeStravaActivity: vi.fn(() => ({ externalId: '7' }))
  }
})
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getByExternalId: vi.fn(async () => null),
    upsert: vi.fn(async () => ({ isNew: true, record: { id: 'w1' } }))
  }
}))
vi.mock('../../../../../server/utils/planned-workout-linking', () => ({
  linkWorkoutToMatchingPlannedWorkout: vi.fn()
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({}))
vi.mock('../../../../../trigger/utils/strava-stream-ingestion', () => ({
  ingestStravaStreamsForWorkout: vi.fn()
}))

const walk = {
  id: 'walk',
  type: 'Walk',
  durationSec: 240,
  date: new Date('2026-06-01T08:00:00Z')
}

describe('Strava sync next to Intervals.icu activities', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findMany).mockReset()
    vi.mocked(workoutRepository.getByExternalId).mockReset()
  })

  it('matches the individual date and duration windows in a bounded number of reads', async () => {
    const activities = Array.from({ length: 205 }, (_, id) => ({
      id,
      start_date: new Date(Date.UTC(2026, 0, 1, id)).toISOString(),
      moving_time: 240,
      type: 'Run'
    }))
    vi.mocked(fetchStravaActivities).mockResolvedValueOnce(Object.freeze([...activities]) as any)
    const copies = activities.map(({ id, start_date }) => ({
      type: 'Run',
      date: new Date(Date.parse(start_date) + 300000),
      durationSec: id % 60 ? 270 : 271
    }))
    const matches = (row: (typeof copies)[number], window: any) =>
      row.date >= window.date.gte &&
      row.date <= window.date.lte &&
      row.durationSec >= window.durationSec.gte &&
      row.durationSec <= window.durationSec.lte
    vi.mocked(prisma.workout.findMany).mockImplementation((async ({ where }: any) =>
      where.source === 'intervals'
        ? (copies.filter((row) => (where.OR ?? [where]).some((w: any) => matches(row, w))) as any)
        : []) as any)
    const skipped = activities.filter((a) =>
      copies.some(
        (c) =>
          Math.abs(+c.date - Date.parse(a.start_date)) <= 300000 &&
          Math.abs(c.durationSec - a.moving_time) <= 30
      )
    ).length
    const result = await runIngestStrava({
      userId: 'user-1',
      startDate: '2026-01-01',
      endDate: '2026-02-01'
    })
    expect(result.skipped).toBe(skipped)
    expect(workoutRepository.upsert).toHaveBeenCalledTimes(activities.length - skipped)
    const queries = vi
      .mocked(prisma.workout.findMany)
      .mock.calls.filter(([args]) => args?.where?.source === 'intervals')
    expect(queries).toHaveLength(3)
    expect(queries[0]![0]?.select).toEqual({
      id: true,
      source: true,
      date: true,
      type: true,
      durationSec: true
    })
  })

  it.each([
    ['imports a run after an equally long walk', [walk], 1],
    [
      'skips a copy next to the walk',
      [walk, { ...walk, type: 'Run', date: new Date('2026-06-01T08:04:02Z') }],
      0
    ]
  ])('%s', async (_name, similar, imported) => {
    h.similar.mockReturnValue(similar)
    await runIngestStrava({ userId: 'user-1', startDate: '2026-06-01', endDate: '2026-06-02' })
    expect(workoutRepository.upsert).toHaveBeenCalledTimes(imported)
  })
})
