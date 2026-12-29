import { athleteWeek } from '../../../fixtures/athlete-week'
import { getWeekSummary } from '../../../../../app/composables/useWeekSummary'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../server/utils/session'
import { prisma } from '../../../../../server/utils/db'
import {
  formatDateUTC,
  getEndOfDayUTC,
  getEndOfLocalDateUTC,
  getStartOfDayUTC,
  getStartOfLocalDateUTC,
  getTimestampDateKey,
  getUserLocalDate
} from '../../../../../server/utils/date'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'
import { calendarNoteRepository } from '../../../../../server/utils/repositories/calendarNoteRepository'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (event: any) => event.query || {})
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  ;(error as any).statusCode = err.statusCode
  return error
})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: async () => null },
    user: {
      findUnique: vi.fn()
    },
    dailyMetric: {
      findMany: vi.fn()
    },
    wellness: {
      findMany: vi.fn(async () => [])
    },
    plannedWorkout: {
      findMany: vi.fn()
    },
    event: { findMany: vi.fn(async () => []) },
    workout: { findMany: vi.fn(async () => []) },
    goal: {
      findMany: vi.fn()
    },
    metricHistory: {
      findMany: vi.fn()
    },
    personalBest: {
      findMany: vi.fn()
    },
    $queryRaw: vi.fn(async () => [])
  }
}))

vi.mock('../../../../../server/utils/date', () => ({
  formatDateUTC: vi.fn((date: Date, _format?: string) => date.toISOString().split('T')[0]),
  getUserLocalDate: vi.fn(),
  formatStoredDay: vi.fn((date: Date) => date.toISOString().slice(0, 10)),
  getTimestampDateKey: vi.fn(),
  getStartOfDayUTC: vi.fn(),
  getEndOfDayUTC: vi.fn(),
  getStartOfLocalDateUTC: vi.fn(),
  getEndOfLocalDateUTC: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getForUser: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getForUser: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/calendarNoteRepository', () => ({
  calendarNoteRepository: {
    getForUser: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn()
}))

vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlansForRange: vi.fn(
      async () => new Map([['2026-03-12', { plan: { dailyTotals: { calories: 2300 } } }]])
    ),
    getMetabolicStatesForRange: vi.fn(async () => new Map())
  }
}))

vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: {
    resolveEffectiveWeight: vi.fn()
  }
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/calendar/index.get')
  return mod.default
}

describe('GET /api/calendar threshold milestones', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      timezone: 'UTC',
      weight: 72,
      weightSourceMode: 'PROFILE',
      ftp: 250,
      nutritionTrackingEnabled: false
    } as any)
    vi.mocked(getUserLocalDate).mockReturnValue(new Date('2026-03-12T00:00:00Z'))
    vi.mocked(getStartOfDayUTC).mockImplementation((_tz, date) => date!)
    vi.mocked(getEndOfDayUTC).mockImplementation((_tz, date) => date!)
    vi.mocked(getStartOfLocalDateUTC).mockImplementation((_tz: string, dateStr: string) => {
      return new Date(`${dateStr}T00:00:00.000Z`)
    })
    vi.mocked(getEndOfLocalDateUTC).mockImplementation((_tz: string, dateStr: string) => {
      return new Date(`${dateStr}T23:59:59.999Z`)
    })
    vi.mocked(getTimestampDateKey).mockImplementation(
      (date: Date) => date.toISOString().split('T')[0]
    )
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([] as any)
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([] as any)
    vi.mocked(calendarNoteRepository.getForUser).mockResolvedValue([] as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([] as any)
    vi.mocked(prisma.dailyMetric.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.personalBest.findMany).mockResolvedValue([] as any)
  })

  it.each([
    [83, 9, 83],
    [0, 9, 0],
    [null, 9, 90],
    [null, 10, 100],
    [null, 93, 93],
    [null, null, 76]
  ])(
    'returns a calendar percentage for score %s and quality %s',
    async (sleepScore, sleepQuality, expected) => {
      const date = new Date('2026-03-12')
      vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
      vi.mocked(prisma.dailyMetric.findMany).mockResolvedValue([{ date, sleepScore: 76 }] as any)
      vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
        { date, sleepQuality, sleepScore }
      ] as any)
      const result = await (
        await getHandler()
      )({ query: { startDate: '2026-03-12', endDate: '2026-03-12' } } as any)
      expect(result.wellnessByDate['2026-03-12'].sleepScore).toBe(expected)
    }
  )

  it('retains the food record and hydration when estimating a missing target', async () => {
    const date = new Date('2026-03-12')
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      timezone: 'UTC',
      nutritionTrackingEnabled: true
    } as any)
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([{ id: 'plan', date }] as any)
    vi.mocked(nutritionRepository.getForUser).mockResolvedValueOnce([
      { date, id: 'food', waterMl: 750 }
    ] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: '2026-03-12', endDate: '2026-03-12' } } as any)
    expect(result.nutritionByDate['2026-03-12']).toMatchObject({
      id: 'food',
      waterMl: 750,
      caloriesGoal: 2300,
      startingGlycogen: 85
    })
  })
  it.each([{}, { includeNutrition: 'true' }])(
    'returns nutrition for the default and enabled query %j',
    async (query) => {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        timezone: 'UTC',
        nutritionTrackingEnabled: true
      } as any)
      vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
      vi.mocked(nutritionRepository.getForUser).mockResolvedValueOnce([
        { date: new Date('2026-03-12'), calories: 2000 }
      ] as any)
      const result = await (
        await getHandler()
      )({ query: { ...query, startDate: '2026-03-12', endDate: '2026-03-12' } } as any)
      expect(result.nutritionByDate['2026-03-12'].calories).toBe(2000)
    }
  )
  it('estimates the targets of a race day without a planned workout', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      timezone: 'UTC',
      nutritionTrackingEnabled: true
    } as any)
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    const race = { title: 'Marathon', type: 'Run', date: new Date('2026-03-12') }
    vi.mocked(prisma.event.findMany).mockImplementation((async ({ where }: any) =>
      where.expectedDuration ? [{ ...race, id: 'race', expectedDuration: 4 }] : []) as any)
    const plan = { windows: [], dailyTotals: { carbs: 600 } }
    vi.mocked(metabolicService.calculateFuelingPlansForRange).mockResolvedValue(
      new Map([['2026-03-12', { success: true, skipped: false, plan }]])
    )
    try {
      const result = await (
        await getHandler()
      )({ query: { startDate: '2026-03-11', endDate: '2026-03-13' } } as any)
      expect(result.nutritionByDate).toMatchObject({ '2026-03-12': { carbsGoal: 600 } })
    } finally {
      vi.mocked(prisma.event.findMany).mockResolvedValue([])
    }
  })
  it('can omit nutrition for a tracking athlete', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      timezone: 'UTC',
      nutritionTrackingEnabled: true
    } as any)
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    const result = await (await getHandler())({ query: { includeNutrition: 'false' } } as any)
    expect(nutritionRepository.getForUser).not.toHaveBeenCalled()
    expect(result.nutritionByDate).toEqual({})
  })
  it('selects imported all-day metadata without exposing it', async () => {
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(calendarNoteRepository.getForUser).mockResolvedValueOnce([
      {
        id: 'sick',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-01-03'),
        source: 'intervals',
        rawJson: { end_date_local: '2026-01-03T00:00:00' }
      }
    ] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: '2026-01-01', endDate: '2026-01-03' } } as any)
    expect(calendarNoteRepository.getForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ select: expect.objectContaining({ rawJson: true }) })
    )
    expect(result.activities[0].displayEndDate).toBe('2026-01-02T00:00:00.000Z')
    expect(result.activities[0]).not.toHaveProperty('rawJson')
  })
  it('keeps the plan and omits only the matching day of an imported race', async () => {
    const date = new Date('2026-01-01')
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([
      { id: 'plan', externalId: '42', date, title: 'Tour' }
    ] as any)
    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([
      { id: 'race', externalId: '42', date, endDate: new Date('2026-01-02'), title: 'Tour' },
      { id: 'other', externalId: '43', date, title: 'Tour' },
      { id: 'local', externalId: null, date, title: 'Tour' }
    ] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: '2026-01-01', endDate: '2026-01-02' } } as any)
    const selection = expect.objectContaining({
      select: expect.objectContaining({ externalId: true })
    })
    expect(prisma.event.findMany).toHaveBeenCalledWith(selection)
    expect(prisma.plannedWorkout.findMany).toHaveBeenCalledWith(selection)
    expect(result.activities.map((a: any) => a.id).sort()).toEqual([
      'local',
      'other',
      'plan',
      'race'
    ])
    expect(result.activities.find((a: any) => a.id === 'race').date).toBe(
      '2026-01-02T00:00:00.000Z'
    )
  })
  it('keeps an imported race visible once its plan is completed', async () => {
    const date = new Date('2026-01-01')
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([
      { id: 'plan', externalId: '42', date, title: 'Tour' }
    ] as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      {
        id: 'ride',
        date,
        title: 'Ride',
        plannedWorkoutId: 'plan',
        plannedWorkout: { id: 'plan', date }
      }
    ] as any)
    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([
      { id: 'race', externalId: '42', date, title: 'Tour' }
    ] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: '2026-01-01', endDate: '2026-01-02' } } as any)
    expect(result.activities.map((a: any) => a.id).sort()).toEqual(['race', 'ride'])
  })
  it('shows only the scheduled entry when a race was recorded the next day', async () => {
    const date = new Date('2026-01-01')
    const plan = {
      id: 'plan',
      externalId: '42',
      date,
      title: 'Tour',
      completedWorkouts: [{ id: 'ride' }]
    }
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([plan] as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      {
        id: 'ride',
        date: new Date('2026-01-02T12:00Z'),
        plannedWorkoutId: plan.id,
        plannedWorkout: plan
      }
    ] as any)
    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([{ ...plan, id: 'race' }] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: '2026-01-01', endDate: '2026-01-02' } } as any)
    expect(result.activities.map((a: any) => a.id).sort()).toEqual(['plan', 'ride'])
  })
  it('shows a plan as done when its workout lies outside the days shown', async () => {
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([
      { id: 'done', date: new Date('2026-01-01'), completedWorkouts: [{ id: 'ride' }] },
      { id: 'open', date: new Date('2026-01-01'), completedWorkouts: [] },
      { id: 'ticked', date: new Date('2026-01-01'), completed: true, completedWorkouts: [] }
    ] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: '2026-01-01', endDate: '2026-01-02' } } as any)
    const find = (id: string) => result.activities.find((a: any) => a.id === id)
    expect(find('done')).toMatchObject({ status: 'completed_plan', isDoneElsewhere: true })
    expect(find('open')).toMatchObject({ status: 'missed', isDoneElsewhere: false })
    expect(find('ticked')).toMatchObject({ status: 'completed_plan', isDoneElsewhere: false })
  })
  it('includes overlapping standalone events on each visible date without duplicating goals', async () => {
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([
      { id: 'race', title: 'Tour', date: new Date('2025-12-31'), endDate: new Date('2026-01-02') }
    ] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: '2026-01-01', endDate: '2026-01-03' } } as any)
    expect(prisma.event.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'user-1', goals: { none: {} } })
      })
    )
    expect(result.activities[0]).toMatchObject({ source: 'event', id: 'race' })
    expect(result.activities.map((a: any) => [a.type, a.date])).toEqual([
      ['Event', '2026-01-01T00:00:00.000Z'],
      ['Event', '2026-01-02T00:00:00.000Z']
    ])
  })
  it.each([
    ['POWER_20M', 'CYCLE', 'POWER_20M', '20M Power (250W)'],
    ['POWER_20M', 'RUN', 'RUN_POWER_20M', 'Running 20M Power (250W)'],
    ['OTHER_POWER_20M', 'OTHER', 'OTHER_POWER_20M', 'Other Sports 20M Power (250W)']
  ])('names the sport of a %s record of %s', async (type, category, metric, title) => {
    const handler = await getHandler()
    const date = new Date('2025-02-05T10:00:00Z')
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.personalBest.findMany).mockResolvedValue([
      { id: 'pb-1', type, category, value: 250, unit: 'W', date }
    ] as any)

    const result = await handler({} as any)

    expect(result.activities.find((activity: any) => activity.source === 'pb')).toMatchObject({
      metric,
      title
    })
  })

  it('returns threshold milestones on the workout date with sport-specific titles', async () => {
    const handler = await getHandler()
    const workoutDate = new Date('2025-02-05T10:00:00Z')

    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([
      {
        id: 'mh-1',
        type: 'FTP',
        value: 266,
        oldValue: 250,
        date: workoutDate,
        sportProfileName: 'Cycling',
        notes: 'Detected for Cycling profile.'
      }
    ] as any)

    const result = await handler({
      query: {
        startDate: '2025-02-01T00:00:00Z',
        endDate: '2025-02-10T00:00:00Z'
      }
    } as any)

    expect(result.activities).toEqual([
      expect.objectContaining({
        id: 'mh-1',
        source: 'threshold',
        // The web app reads the UTC day of a milestone
        date: '2025-02-05T00:00:00.000Z',
        title: 'Cycling FTP: 250 → 266W',
        sportProfileName: 'Cycling'
      })
    ])
  })

  it('shows every race of a goal under its own title', async () => {
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(prisma.goal.findMany).mockResolvedValue([
      {
        id: 'goal',
        title: 'Spring races',
        eventDate: new Date('2026-01-03'),
        events: [
          { title: 'Main race', date: new Date('2026-01-03'), endDate: null },
          { title: 'Tune-up', date: new Date('2026-01-01'), endDate: null }
        ]
      }
    ] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: '2026-01-01', endDate: '2026-01-04' } } as any)
    expect(
      result.activities
        .filter((a: any) => a.source === 'goal')
        .map((a: any) => [a.date.slice(0, 10), a.title])
        .sort()
    ).toEqual([
      ['2026-01-01', 'Tune-up'],
      ['2026-01-03', 'Spring races']
    ])
  })
  it('names both races when a stage race and a sprint share a goal and a day', async () => {
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(prisma.goal.findMany).mockResolvedValue([
      {
        id: 'goal',
        title: 'Winter races',
        targetDate: new Date('2027-01-01'),
        events: [
          { title: 'Tour', date: new Date('2026-12-31'), endDate: new Date('2027-01-01') },
          { title: 'Sprint', date: new Date('2027-01-01'), endDate: null }
        ]
      }
    ] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: '2027-01-01', endDate: '2027-01-01' } } as any)
    expect(result.activities).toHaveLength(1)
    expect(result.activities[0].title).toContain('Winter races')
    expect(result.activities[0].title).toContain('Tour')
    expect(result.activities[0].title).toContain('Sprint')
  })

  it('shows a goal on each day of its event over several days (CW-1219)', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([
      {
        id: 'goal-1',
        title: 'Tour',
        status: 'ACTIVE',
        targetDate: new Date('2025-02-11T00:00:00Z'),
        events: [
          { date: new Date('2025-02-09T00:00:00Z'), endDate: new Date('2025-02-11T00:00:00Z') }
        ]
      }
    ] as any)

    const result = await handler({
      query: { startDate: '2025-02-01T00:00:00Z', endDate: '2025-02-10T00:00:00Z' }
    } as any)

    expect(result.activities.map((a: any) => a.date.slice(0, 10)).sort()).toEqual([
      '2025-02-09',
      '2025-02-10'
    ])
  })

  it('queries planned workouts by their calendar days', async () => {
    const handler = await getHandler()

    vi.mocked(getStartOfLocalDateUTC).mockReturnValue(new Date('2026-07-16T04:00:00.000Z'))
    vi.mocked(getEndOfLocalDateUTC).mockReturnValue(new Date('2026-07-20T03:59:59.999Z'))

    await handler({
      query: {
        startDate: '2026-07-16T00:00:00Z',
        endDate: '2026-07-19T00:00:00Z'
      }
    } as any)

    expect(prisma.plannedWorkout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-1',
          date: {
            gte: new Date('2026-07-16T00:00:00.000Z'),
            lte: new Date('2026-07-19T00:00:00.000Z')
          }
        })
      })
    )
  })

  it('shows a skipped workout as skipped, and leaves it out of the planned load', async () => {
    const handler = await getHandler()
    const planned = (id: string, completionStatus: string) => ({
      id,
      userId: 'user-1',
      date: new Date('2026-07-16T00:00:00.000Z'),
      title: id,
      type: 'Ride',
      tss: 50,
      durationSec: 3600,
      completed: false,
      completionStatus
    })
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      planned('skipped', 'SKIPPED'),
      planned('open', 'PENDING')
    ] as any)

    const result: any = await handler({
      query: { startDate: '2026-07-16T00:00:00Z', endDate: '2026-07-19T00:00:00Z' }
    } as any)

    const activity = result.activities.find((a: any) => a.id === 'skipped')
    expect(activity).toMatchObject({ status: 'skipped', completionStatus: 'SKIPPED' })
    expect(result.daySummaries['2026-07-16']).toMatchObject({ plannedCount: 1, plannedTss: 50 })
  })

  it('includes the athlete-timezone dateKey on completed activities to match daySummaries', async () => {
    const handler = await getHandler()
    vi.mocked(getTimestampDateKey).mockReturnValue('2026-07-16')
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      {
        id: 'w-late',
        title: 'Evening Ride',
        date: new Date('2026-07-17T01:30:00.000Z'),
        type: 'Ride',
        durationSec: 3600,
        tss: 60,
        isDuplicate: false
      }
    ] as any)

    const result: any = await handler({
      query: { startDate: '2026-07-16T00:00:00Z', endDate: '2026-07-19T00:00:00Z' }
    } as any)

    const activity = result.activities.find((a: any) => a.id === 'w-late')
    expect(activity).toMatchObject({ id: 'w-late', dateKey: '2026-07-16' })
    expect(result.daySummaries['2026-07-16']).toMatchObject({ completedTss: 60 })
  })

  it('finds a race late on the last day in UTC, also east of UTC (CW-1458)', async () => {
    const handler = await getHandler()
    vi.mocked(getEndOfLocalDateUTC).mockImplementation(
      (_tz: string, dateStr: string) => new Date(`${dateStr}T14:59:59.999Z`)
    )
    const date = new Date('2025-08-31T20:00:00Z')
    vi.mocked(prisma.event.findMany).mockImplementation((async ({ where }: any) =>
      date <= where.date.lte ? [{ id: 'race', title: 'Race', date }] : []) as any)

    const result = await handler({
      query: { startDate: '2025-08-01', endDate: '2025-08-31' }
    } as any)

    expect(result.activities).toEqual([
      expect.objectContaining({ id: 'race', dateKey: '2025-08-31' })
    ])
  })

  it('does not judge half a ride against the whole plan when the other recording falls outside the view', async () => {
    const handler = await getHandler()
    const date = new Date('2026-02-01')
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      {
        id: 'first',
        type: 'Ride',
        date,
        durationSec: 1800,
        plannedWorkoutId: 'plan',
        plannedWorkout: {
          id: 'plan',
          type: 'Ride',
          date,
          durationSec: 3600,
          completedWorkouts: [{ id: 'first' }, { id: 'second' }]
        }
      }
    ] as any)
    const result = await handler({
      query: { startDate: '2026-02-01', endDate: '2026-02-01' }
    } as any)
    const selection = vi.mocked(workoutRepository.getForUser).mock.calls[0]?.[1]?.select
    expect(selection?.plannedWorkout).toMatchObject({
      select: { completedWorkouts: { where: { isDuplicate: false }, select: { id: true } } }
    })
    expect(selection?.plannedWorkout).not.toHaveProperty('select._count')
    expect(result.activities).toContainEqual(
      expect.objectContaining({ id: 'first', sharesPlan: true })
    )
  })

  it('counts the plan of a moved workout on the day of the plan', async () => {
    const handler = await getHandler()
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      {
        id: 'w1',
        date: new Date('2026-02-02T10:00:00Z'),
        durationSec: 3600,
        tss: 40,
        plannedWorkoutId: 'p1',
        plannedWorkout: { id: 'p1', date: new Date('2026-02-01'), type: 'Run', tss: 50 }
      }
    ] as any)

    const { daySummaries } = await handler({
      query: { startDate: '2026-01-26', endDate: '2026-03-01' }
    } as any)

    const done = { plannedCount: 1, completedCount: 1, plannedTss: 50 }
    expect(daySummaries['2026-02-01']).toMatchObject({ ...done, completedTss: 0 })
    expect(daySummaries['2026-02-02']).toMatchObject({ plannedCount: 0, completedTss: 40 })
  })

  it('asks for notes from the start of the first calendar day, also west of UTC', async () => {
    const handler = await getHandler()
    vi.mocked(getStartOfLocalDateUTC).mockImplementation(
      (_tz: string, dateStr: string) => new Date(`${dateStr}T05:00:00.000Z`)
    )

    await handler({
      query: { startDate: '2026-07-16T00:00:00Z', endDate: '2026-07-19T00:00:00Z' }
    } as any)

    const { startDate } = vi.mocked(calendarNoteRepository.getForUser).mock.calls[0]![1] as any
    expect(startDate).toEqual(new Date('2026-07-16T00:00:00.000Z'))
  })

  it('prefers sleep recorded in seconds over the secondary daily value', async () => {
    const date = new Date(athleteWeek.sunday)
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { date, sleepHours: null, sleepSecs: 27000 }
    ] as any)
    vi.mocked(prisma.dailyMetric.findMany).mockResolvedValue([{ date, hoursSlept: 5 }] as any)
    const { wellnessByDate } = await (
      await getHandler()
    )({ query: { startDate: athleteWeek.sunday, endDate: athleteWeek.sunday } } as any)
    expect(wellnessByDate[athleteWeek.sunday].hoursSlept).toBe(7.5)
  })

  it('labels readiness of 45 as strained like the coach list', async () => {
    const date = new Date(athleteWeek.sunday)
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([{ date, readiness: 45 }] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: athleteWeek.sunday, endDate: athleteWeek.sunday } } as any)
    expect(result.daySummaries[athleteWeek.sunday].readinessStatus).toBe('strained')
  })

  it('uses the recorded readiness scale before falling back to recovery', async () => {
    const date = new Date(athleteWeek.sunday)
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    const history = [{ source: 'manual_edit', changes: { readiness: { old: null, new: 8 } } }]
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ id: 'reading', history }])
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { id: 'reading', date, readiness: 8, recoveryScore: 81 }
    ] as any)
    const result = await (
      await getHandler()
    )({ query: { startDate: athleteWeek.sunday, endDate: athleteWeek.sunday } } as any)
    expect(result.daySummaries[athleteWeek.sunday]).toMatchObject({
      readinessScore: 8,
      readinessStatus: 'low'
    })
    expect(result.wellnessByDate[athleteWeek.sunday].recoveryScore).toBe(81)
  })

  async function springSunday() {
    const { timezone, ride, plans, sunday } = athleteWeek
    const date = new Date(sunday)
    const dates = await vi.importActual<typeof import('../../../../../server/utils/date')>(
      '../../../../../server/utils/date'
    )
    vi.mocked(getTimestampDateKey).mockImplementation(dates.getTimestampDateKey)
    vi.mocked(getStartOfLocalDateUTC).mockImplementation(dates.getStartOfLocalDateUTC)
    vi.mocked(getEndOfLocalDateUTC).mockImplementation(dates.getEndOfLocalDateUTC)
    vi.mocked(getUserLocalDate).mockReturnValue(new Date('2026-03-09'))
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      timezone,
      nutritionTrackingEnabled: false
    } as any)
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([ride] as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue(
      plans.map((p) => ({ ...p, date })) as any
    )
    const { activities, daySummaries } = await (
      await getHandler()
    )({ query: { startDate: sunday, endDate: sunday } } as any)
    return { day: daySummaries[sunday], week: getWeekSummary([{ date, activities }]) }
  }

  it.each([{ type: 'Note' }, { type: 'Other', category: 'Note' }])(
    'keeps a linked note out of both targets %o',
    async (note) => {
      const date = new Date(athleteWeek.sunday)
      vi.mocked(prisma.metricHistory.findMany).mockResolvedValue([])
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([
        { ...athleteWeek.ride, date, plannedWorkout: { id: 'note', date, tss: 20, ...note } }
      ] as any)
      const { activities, daySummaries } = await (
        await getHandler()
      )({ query: { startDate: athleteWeek.sunday, endDate: athleteWeek.sunday } } as any)
      expect(daySummaries[athleteWeek.sunday].plannedTss).toBe(0)
      expect(getWeekSummary([{ date, activities }]).targetTss).toBe(0)
    }
  )
  it('includes a session marked done without a recording in the day load', async () => {
    const { day, week } = await springSunday()
    expect(day.completedTss).toBe(week.tss)
  })

  it('excludes notes, rest and skipped sessions from weekly targets just like the day', async () => {
    const { day, week } = await springSunday()
    expect(day).toMatchObject({ plannedCount: 1, completedCount: 1, plannedTss: 35 })
    expect(week).toMatchObject({
      targetTss: day.plannedTss,
      targetDuration: 2400,
      duration: 5100,
      tss: 35,
      plannedTss: 0
    })
  })
})
