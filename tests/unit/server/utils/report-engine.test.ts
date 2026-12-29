import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOGGED_FOOD_WHERE } from '../../../../shared/nutrition-intake'
import {
  convertStructuredToMarkdown,
  fetchReportContext,
  renderPrompt
} from '../../../../server/utils/report-engine'
import { seed } from '../../../../cli/db/seeds/report-templates'
import { withCurrentDefinition } from '../../../../server/utils/report-template'
import { nutritionRepository } from '../../../../server/utils/repositories/nutritionRepository'
import { prisma } from '../../../../server/utils/db'
import { workoutRepository } from '../../../../server/utils/repositories/workoutRepository'
import { attachStreamsToWorkouts } from '../../../../server/utils/repositories/workoutStreamRepository'

// No body measurements: the profile weight is the current one
vi.mock('../../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

vi.mock('../../../../server/utils/db', () => ({ prisma: { user: { findUnique: vi.fn() } } }))
vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn() }
}))
vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: vi.fn()
}))
vi.mock('../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: async (_userId: string, type: string) => ({
      id: type === 'Run' ? 'run' : 'other',
      hrZones: [{ name: `${type} Z1`, min: 100, max: 120 }]
    })
  }
}))
vi.mock('../../../../server/utils/gemini', () => ({
  buildWorkoutSummary: vi.fn(() => ''),
  buildMetricsSummary: vi.fn(() => '')
}))

describe('fetchReportContext', () => {
  beforeEach(() => {
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([])
    vi.mocked(attachStreamsToWorkouts).mockResolvedValue([
      {
        id: 'w1',
        date: new Date('2026-11-01'),
        streams: { time: [0], lapSplits: [{ pace: '5:00/km', paceSeconds: 300 }] }
      },
      { id: 'w2', date: new Date('2026-11-02'), streams: null }
    ] as any)
  })

  it.each([
    ['Miles', '8:03/mi'],
    ['Kilometers', '5:00/km']
  ])('gives stored lap paces in the unit of a %s athlete', async (distanceUnits, pace) => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1', distanceUnits } as any)

    const context = await fetchReportContext('u1', {
      sources: [{ entity: 'workout', key: 'workouts' }]
    })

    expect(context.workouts[0].streams).toEqual({
      time: [0],
      lapSplits: [{ pace, paceSeconds: 300 }]
    })
    expect(context.workouts[1].streams).toBeNull()
  })
})

describe('fetchReportContext ranges', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-25T12:00:00Z'))
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1' } as any)
    vi.mocked(workoutRepository.getForUser).mockClear().mockResolvedValue([])
    vi.mocked(attachStreamsToWorkouts).mockImplementation(async (records: any) => records)
  })
  afterEach(() => vi.useRealTimers())

  it('filters by sport before the limit and covers the found workouts', async () => {
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { id: 'w2', date: new Date('2026-12-10T09:00:00Z') },
      { id: 'w1', date: new Date('2026-11-20T09:00:00Z') }
    ] as any)

    const context = await fetchReportContext('u1', {
      sources: [{ entity: 'workout', filter: { type: ['Ride'] }, limit: 3 }]
    })

    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]).toMatchObject({
      // A FIT file names a ride `Cycling`
      where: { type: { in: expect.arrayContaining(['Ride', 'Cycling']) } },
      limit: 3
    })
    expect(context.dateRange).toEqual({
      start: new Date('2026-11-20T09:00:00Z'),
      end: new Date('2026-12-10T09:00:00Z')
    })
  })

  it('covers the days up to the request, also when the job starts after midnight', async () => {
    vi.setSystemTime(new Date('2026-05-11T00:01:00Z'))
    const requestedAt = new Date('2026-05-10T23:59:00Z')

    const context = await fetchReportContext(
      'u1',
      { sources: [{ entity: 'workout', range: { type: 'days', value: 7 } }] },
      requestedAt
    )

    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]).toMatchObject({
      startDate: new Date('2026-05-04T00:00:00Z'),
      endDate: new Date('2026-05-10T23:59:59.999Z')
    })
    expect(context.dateRange).toEqual({ start: new Date('2026-05-04T00:00:00Z'), end: requestedAt })
  })

  it('counts today as one of the last 7 days', async () => {
    const context = await fetchReportContext('u1', {
      sources: [{ entity: 'workout', range: { type: 'days', value: 7 } }]
    })

    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.startDate).toEqual(
      new Date('2026-12-19T00:00:00Z')
    )
    expect(context.dateRange.start).toEqual(new Date('2026-12-19T00:00:00Z'))
  })
})

describe('Last 3 Workouts template', () => {
  let seeded: any
  const zones = '{{sport_settings_context}}'

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const create = vi.fn()
    await seed({ reportTemplate: { findUnique: async () => null, create } } as any)
    seeded = create.mock.calls[0]![0].data
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1' } as any)
    vi.mocked(attachStreamsToWorkouts).mockImplementation(async (records: any) => records)
    vi.mocked(workoutRepository.getForUser)
      .mockClear()
      .mockResolvedValue([
        { id: 'w3', date: new Date(), type: 'Run' },
        { id: 'w2', date: new Date(), type: 'Swim' },
        { id: 'w1', date: new Date(), type: 'Run' }
      ] as any)
  })

  /** The row as the first version of the seed wrote it */
  const stored = () => ({
    ...seeded,
    inputConfig: {
      sources: [
        {
          entity: 'workout',
          key: 'workouts',
          filter: { type: ['Ride', 'VirtualRide', 'Cycling'] },
          limit: 3
        },
        { entity: 'sport_settings', key: 'sportSettings', activityType: 'Ride' }
      ]
    },
    outputConfig: {
      promptTemplate: `You are a friendly, supportive cycling coach. (Last 3 Cycling Sessions) ${zones}`
    }
  })

  it.each([
    ['seeded', () => seeded],
    ['stored before', () => stored()]
  ])('reads every sport with its zones when %s', async (_name, build) => {
    const template = withCurrentDefinition(build())
    const context = await fetchReportContext('u1', template.inputConfig)
    const prompt = renderPrompt(template.outputConfig.promptTemplate, context)

    const query = vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!
    expect(query.where).toBeUndefined()
    expect(query.limit).toBe(3)
    expect(prompt).toContain('Run:\nHeart Rate Zones:\n- Run Z1: 100-120 bpm')
    expect(prompt).toContain('Swim:\nHeart Rate Zones:\n- Swim Z1: 100-120 bpm')
    expect(prompt.toLowerCase()).not.toContain('cycling')
  })

  it('leaves a cycling template of an athlete as it is', () => {
    const own = { ...stored(), id: 'own', isSystem: false }
    expect(withCurrentDefinition(own)).toBe(own)
  })
})

it('counts only logged nutrition days towards the limit', async () => {
  vi.mocked(prisma.user.findUnique).mockResolvedValue({
    id: 'u1',
    nutritionTrackingEnabled: true
  } as any)

  await fetchReportContext('u1', { sources: [{ entity: 'nutrition', limit: 3 }] })

  expect(vi.mocked(nutritionRepository.getForUser).mock.calls[0]![1]).toMatchObject({
    where: LOGGED_FOOD_WHERE,
    limit: 3
  })
})

describe('convertStructuredToMarkdown', () => {
  const baseAnalysis = {
    title: 'Weekly Analysis',
    date: '2026-07-21 to 2026-07-27',
    executive_summary: 'Solid week overall.',
    metrics_summary: {
      total_duration_minutes: 320,
      total_tss: 410,
      avg_power: 210,
      avg_heart_rate: 145,
      total_distance_km: 42.195
    }
  }

  it('formats total distance in kilometers when the athlete prefers Kilometers', () => {
    const markdown = convertStructuredToMarkdown(baseAnalysis, 'Kilometers')

    expect(markdown).toContain('**Total Distance**: 42.20 km')
    expect(markdown).not.toMatch(/\bmi\b/)
  })

  it('formats total distance in kilometers when distanceUnits is not provided', () => {
    const markdown = convertStructuredToMarkdown(baseAnalysis)

    expect(markdown).toContain('**Total Distance**: 42.20 km')
  })

  it('formats total distance in miles when the athlete prefers Miles', () => {
    const markdown = convertStructuredToMarkdown(baseAnalysis, 'Miles')

    expect(markdown).toContain('**Total Distance**: 26.22 mi')
    expect(markdown).not.toContain('km')
  })

  it('omits the distance line entirely when no distance metric is present', () => {
    const analysisWithoutDistance = {
      ...baseAnalysis,
      metrics_summary: { ...baseAnalysis.metrics_summary, total_distance_km: undefined }
    }

    const markdown = convertStructuredToMarkdown(analysisWithoutDistance, 'Miles')

    expect(markdown).not.toContain('Total Distance')
  })
})

it.each([
  ['Pacific/Honolulu', '2026-01-01', '2025-12-26T10:00:00.000Z'],
  // Jobs queued by older releases do not name one
  [undefined, '2026-01-02', '2025-12-26T11:00:00.000Z']
])('counts the days in the zone of the request, %s (CW-1508)', async (zone, today, start) => {
  vi.mocked(prisma.user.findUnique).mockResolvedValue({
    id: 'u1',
    timezone: 'Pacific/Auckland'
  } as any)
  vi.mocked(workoutRepository.getForUser).mockClear().mockResolvedValue([])
  vi.mocked(attachStreamsToWorkouts).mockResolvedValue([])

  const context = await fetchReportContext(
    'u1',
    { sources: [{ entity: 'workout', key: 'workouts', range: { type: 'days', value: 7 } }] },
    new Date('2026-01-02T09:59:59.999Z'),
    zone
  )

  expect(context.current_date).toBe(today)
  const { startDate } = vi.mocked(workoutRepository.getForUser).mock.calls[0]![1] as any
  expect(startDate.toISOString()).toBe(start)
})
