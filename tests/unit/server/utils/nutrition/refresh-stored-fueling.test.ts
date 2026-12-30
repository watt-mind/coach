import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  refreshFuelingAfterImport,
  refreshStoredFuelingPlans,
  upcomingFuelingDays
} from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { getUserTimezone } from '../../../../../server/utils/date'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'

const { workoutFindMany } = vi.hoisted(() => ({ workoutFindMany: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findMany: workoutFindMany } }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlanForDate: vi.fn(),
    calculateFuelingPlansForRange: vi.fn(),
    recloseDays: vi.fn()
  }
}))
const { refreshPlannedDays } = vi.hoisted(() => ({ refreshPlannedDays: vi.fn() }))
vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { refreshPlannedDays }
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => true)
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

const day = (key: string) => new Date(`${key}T00:00:00Z`)

describe('refreshStoredFuelingPlans', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-21T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('plans days within two weeks in one pass, without those that are locked (CW-1301)', async () => {
    const rows = ['2026-07-21', '2026-07-22', '2026-07-23', '2026-08-03', '2026-08-04']
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue(
      rows.map((key) => ({ date: day(key), isManualLock: key === '2026-07-22' })) as any
    )
    await refreshStoredFuelingPlans('u', rows.map(day), 'Test')

    expect(vi.mocked(metabolicService.calculateFuelingPlansForRange).mock.calls).toEqual([
      [
        'u',
        day('2026-07-21'),
        day('2026-08-03'),
        { persist: true, onlyDays: new Set(['2026-07-21', '2026-07-23', '2026-08-03']) }
      ]
    ])
    expect(vi.mocked(metabolicService.calculateFuelingPlanForDate).mock.calls).toEqual([
      ['u', day('2026-08-04'), { persist: true }]
    ])
  })

  it.each([
    [true, 1],
    [false, 0]
  ])('with past days %s closes the ended days again %i times', async (includePast, times) => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
    await refreshStoredFuelingPlans('u', [day('2026-07-18')], 'Test', { includePast })
    expect(metabolicService.recloseDays).toHaveBeenCalledTimes(times)
  })

  it('does not rebuild a day already calculated during the settings refresh', async () => {
    const today = day('2026-07-21')
    const tomorrow = day('2026-07-22')
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      { date: today },
      { date: tomorrow }
    ] as any)
    await refreshStoredFuelingPlans('u', upcomingFuelingDays(today, 1), 'MetricsService', {
      alreadyCalculated: today
    })
    expect(
      vi.mocked(metabolicService.calculateFuelingPlanForDate).mock.calls.map((call) => call[1])
    ).toEqual([tomorrow])
  })
  it('refreshes stored, unlocked days from today on, with those that load for them, and survives a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      { date: day('2026-07-21'), isManualLock: false },
      { date: day('2026-07-22'), isManualLock: true },
      { date: day('2026-07-23'), isManualLock: false },
      { date: day('2026-07-24'), isManualLock: false }
    ] as any)
    vi.mocked(metabolicService.calculateFuelingPlansForRange).mockRejectedValueOnce(
      new Error('boom')
    )
    vi.mocked(metabolicService.calculateFuelingPlanForDate).mockRejectedValueOnce(new Error('boom'))

    await expect(
      refreshStoredFuelingPlans(
        'user-1',
        // 07-20 is past, 07-25 has no row, 07-23 can hold carbohydrate for 07-24
        ['2026-07-20', '2026-07-21', '2026-07-22', '2026-07-24', '2026-07-25'].map(day),
        'Test'
      )
    ).resolves.toBeUndefined()

    expect(
      vi.mocked(metabolicService.calculateFuelingPlanForDate).mock.calls.map((call) => call[1])
    ).toEqual([day('2026-07-21'), day('2026-07-23'), day('2026-07-24')])
    // Days without a row can still be in the weekly plan
    const [, plannedDays] = refreshPlannedDays.mock.calls[0]!
    expect(plannedDays).toContain('2026-07-25')
    expect(plannedDays).not.toContain('2026-07-22')
  })

  it('creates the given days on request, but not those that load for them', async () => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
    await refreshStoredFuelingPlans('user-1', [day('2026-07-24')], 'Test', { createMissing: true })

    expect(vi.mocked(metabolicService.calculateFuelingPlanForDate).mock.calls).toEqual([
      ['user-1', day('2026-07-24'), { persist: true }]
    ])
    expect(refreshPlannedDays).toHaveBeenCalledWith('user-1', [
      '2026-07-21',
      '2026-07-22',
      '2026-07-23'
    ])
  })
})

describe('refreshFuelingAfterImport (CW-1391)', () => {
  const ride = (id: string, date: string, extra: object = {}) => ({
    id,
    date: new Date(date),
    durationSec: 3600,
    ...extra
  })
  const refreshed = () => [
    ...vi
      .mocked(metabolicService.calculateFuelingPlansForRange)
      .mock.calls.flatMap((call) => [...call[3]!.onlyDays!].map(day)),
    ...vi.mocked(metabolicService.calculateFuelingPlanForDate).mock.calls.map((call) => call[1])
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-21T12:00:00Z'))
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue(
      [
        '2026-05-01',
        '2026-07-15',
        '2026-07-16',
        '2026-07-17',
        '2026-07-18',
        '2026-07-19',
        '2026-07-20'
      ].map((key) => ({ date: day(key), isManualLock: key === '2026-07-19' })) as any
    )
  })
  afterEach(() => vi.useRealTimers())

  it('refreshes the local days of added, changed and removed workouts', async () => {
    vi.mocked(getUserTimezone).mockResolvedValue('Europe/Budapest')
    const same = ride('same', '2026-07-15T08:00:00Z')
    workoutFindMany
      .mockResolvedValueOnce([
        same,
        ride('changed', '2026-07-16T08:00:00Z'),
        ride('removed', '2026-07-17T08:00:00Z')
      ])
      .mockResolvedValueOnce([
        same,
        ride('changed', '2026-07-16T08:00:00Z', { durationSec: 7200 }),
        // 00:30 on the 20th in Budapest
        ride('added', '2026-07-19T22:30:00Z'),
        // Its day is locked by hand
        ride('locked', '2026-07-19T08:00:00Z')
      ])

    await expect(refreshFuelingAfterImport('user-1', 'Test', async () => 'done')).resolves.toBe(
      'done'
    )
    expect(refreshed()).toEqual([day('2026-07-16'), day('2026-07-17'), day('2026-07-20')])
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
  })

  it('reads one month of workouts and never refreshes an older day', async () => {
    workoutFindMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([ride('old', '2026-05-01T08:00:00Z')])
    await refreshFuelingAfterImport('user-1', 'Test', async () => {})

    expect(workoutFindMany.mock.calls[0]![0].where.date.gte).toEqual(
      new Date('2026-06-20T12:00:00Z')
    )
    expect(refreshed()).toEqual([])
  })

  it('refreshes what a failed import saved, and passes its error on', async () => {
    workoutFindMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([ride('added', '2026-07-20T08:00:00Z')])
    await expect(
      refreshFuelingAfterImport('user-1', 'Test', async () => {
        throw new Error('provider down')
      })
    ).rejects.toThrow('provider down')
    expect(refreshed()).toEqual([day('2026-07-20')])
  })

  it('lets the import run when the workouts cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    workoutFindMany.mockRejectedValue(new Error('db'))
    await expect(refreshFuelingAfterImport('user-1', 'Test', async () => 1)).resolves.toBe(1)
    expect(refreshed()).toEqual([])
  })
})

describe('upcomingFuelingDays', () => {
  it('covers two weeks from today, across a month end', () => {
    const days = upcomingFuelingDays(day('2026-07-21'))

    expect(days).toHaveLength(14)
    expect([days[0], days[13]]).toEqual([day('2026-07-21'), day('2026-08-03')])
    expect(upcomingFuelingDays(day('2026-07-21'), 1)).toEqual(days.slice(1))
  })
})

it('does not snapshot imports with nutrition off', async () => {
  const { isNutritionTrackingEnabled } =
    await import('../../../../../server/utils/nutrition/feature')
  vi.mocked(isNutritionTrackingEnabled).mockResolvedValueOnce(false)
  workoutFindMany.mockClear().mockResolvedValue([])
  expect(await refreshFuelingAfterImport('u', 'import', async () => 42)).toBe(42)
  expect(workoutFindMany).not.toHaveBeenCalled()
})
