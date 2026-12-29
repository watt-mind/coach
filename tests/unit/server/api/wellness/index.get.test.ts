import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'
import { requireAuth } from '../../../../../server/utils/auth-guard'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (event: any) => event.query || {})
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  ;(error as any).statusCode = err.statusCode
  return error
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    bodyMeasurementEntry: { findMany: vi.fn(async () => []) },
    wellness: { findMany: vi.fn(async () => []) },
    llmUsage: {
      findMany: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getForUser: vi.fn()
  }
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/wellness/index.get')
  return mod.default
}

describe('GET /api/wellness', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { id: 'w-1', date: new Date('2026-07-01T00:00:00.000Z') }
    ] as any)
    vi.mocked(prisma.llmUsage.findMany).mockResolvedValue([] as any)
  })

  it('anchors both default dates to the athlete day after midnight in Tokyo', async () => {
    const handler = await getHandler()
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-03-31T16:00:00Z'))
      vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1', timezone: 'Asia/Tokyo' } as any)
      await handler({ query: {} } as any)
      expect(wellnessRepository.getForUser).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          startDate: new Date('2026-01-01'),
          endDate: new Date('2026-04-01')
        })
      )
    } finally {
      vi.useRealTimers()
    }
  })
  it('returns the whole history on request, however long', async () => {
    const handler = await getHandler()
    await handler({ query: { allTime: 'true', endDate: '2026-12-26' } } as any)

    expect(wellnessRepository.getForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ startDate: new Date(0), endDate: new Date('2026-12-26') })
    )
  })

  it('gives the hours of a night that is stored in seconds only', async () => {
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { id: 'w-1', date: new Date('2026-07-01'), sleepHours: null, sleepSecs: 28800 },
      { id: 'w-2', date: new Date('2026-07-02'), sleepHours: 6, sleepSecs: null }
    ] as any)
    const handler = await getHandler()
    const result: any = await handler({ query: { compact: 'true' } } as any)

    expect(result.map((w: any) => w.sleepHours)).toEqual([8, 6])
  })

  it.each(['true', 'false'])(
    'counts zero hours only for a sleepless night (compact=%s)',
    async (compact) => {
      const night = {
        date: new Date('2026-07-01'),
        sleepHours: 0,
        sleepSecs: 0,
        lastSource: 'garmin'
      }
      vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
        { ...night, id: 'missing' },
        { ...night, id: 'entered', date: new Date('2026-06-30') },
        { ...night, id: 'measured', date: new Date('2026-06-29'), sleepSecs: 28800 }
      ] as any)
      vi.mocked(prisma.wellness.findMany).mockResolvedValueOnce([
        { id: 'missing', history: [{ source: 'garmin', changes: 'created' }] },
        { id: 'entered', history: [{ source: 'manual', changedFields: ['sleepHours'] }] }
      ] as any)
      const handler = await getHandler()
      const result: any = await handler({ query: { compact } } as any)

      expect(result.map((w: any) => w.sleepHours)).toEqual([null, 0, 8])
    }
  )

  it('projects Fitness readings and skips feedback only on request', async () => {
    const handler = await getHandler()
    await handler({ query: { compact: 'true' } } as any)
    const select = vi.mocked(wellnessRepository.getForUser).mock.calls[0]![1]!.select
    expect(select).toMatchObject({
      hrv: true,
      readiness: true,
      sleepHours: true,
      restingHr: true,
      spO2: true
    })
    expect(select).not.toHaveProperty('customMetrics')
    expect(prisma.llmUsage.findMany).not.toHaveBeenCalled()
    await handler({ query: {} } as any)
    expect(vi.mocked(wellnessRepository.getForUser).mock.calls[1]![1]!.select?.customMetrics).toBe(
      true
    )
    expect(prisma.llmUsage.findMany).toHaveBeenCalledOnce()
  })

  it('shows a weight as the athlete corrected it in Measurements', async () => {
    const date = new Date('2026-07-01T00:00:00.000Z')
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { id: 'w-1', date, weight: 82 }
    ] as any)
    vi.mocked(prisma.bodyMeasurementEntry.findMany)
      .mockResolvedValueOnce([
        {
          sourceRefId: 'w-1',
          metricKey: 'weight',
          value: 72,
          recordedAt: date,
          customMetrics: { userEdited: true, previousValues: [82] }
        }
      ] as any)
      .mockResolvedValueOnce([])
    const handler = await getHandler()

    expect(await handler({ query: {} } as any)).toMatchObject([{ weight: 72 }])
  })

  it('adds a weight that was moved to a day without a record to the chart data only', async () => {
    const moved = {
      userId: 'user-1',
      sourceRefId: 'w-1',
      metricKey: 'weight',
      value: 70,
      recordedAt: new Date('2026-07-02T09:00:00.000Z'),
      customMetrics: { userEdited: true }
    }
    vi.mocked(prisma.bodyMeasurementEntry.findMany).mockResolvedValue([moved] as any)
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { id: 'w-1', date: new Date('2026-07-01'), weight: null }
    ] as any)
    const handler = await getHandler()
    const weights = async (query: object) =>
      ((await handler({ query } as any)) as any[]).map(({ id, weight }) => [id, weight])

    try {
      expect(await weights({ compact: 'true' })).toEqual([
        [null, 70],
        ['w-1', null]
      ])
      expect(await weights({})).toEqual([['w-1', null]])
    } finally {
      vi.mocked(prisma.bodyMeasurementEntry.findMany).mockResolvedValue([])
    }
  })

  it('defaults to the last 90 days when startDate/endDate are omitted', async () => {
    const handler = await getHandler()
    const before = new Date().setUTCHours(0, 0, 0, 0)

    await handler({ query: {} } as any)

    const after = new Date().setUTCHours(0, 0, 0, 0)
    expect(wellnessRepository.getForUser).toHaveBeenCalledTimes(1)
    const [, options] = vi.mocked(wellnessRepository.getForUser).mock.calls[0]
    expect(options!.orderBy).toEqual({ date: 'desc' })
    expect(options!.limit).toBeUndefined()

    const spanDays =
      (options!.endDate!.getTime() - options!.startDate!.getTime()) / (24 * 60 * 60 * 1000)
    expect(spanDays).toBe(90)
    expect(options!.endDate!.getTime()).toBeGreaterThanOrEqual(before)
    expect(options!.endDate!.getTime()).toBeLessThanOrEqual(after)
  })

  it('forwards custom startDate and endDate to the repository', async () => {
    const handler = await getHandler()

    const result = await handler({
      query: {
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2026-07-29T00:00:00.000Z'
      }
    } as any)

    expect(wellnessRepository.getForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        endDate: new Date('2026-07-29T00:00:00.000Z'),
        orderBy: { date: 'desc' },
        select: expect.objectContaining({ id: true, date: true })
      })
    )
    expect(result).toEqual([
      expect.objectContaining({
        id: 'w-1',
        llmUsageId: undefined,
        feedback: undefined,
        feedbackText: undefined
      })
    ])
  })

  it('accepts a YTD-length range without truncating to 90 days', async () => {
    const handler = await getHandler()

    await handler({
      query: {
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2026-07-29T12:00:00.000Z'
      }
    } as any)

    const [, options] = vi.mocked(wellnessRepository.getForUser).mock.calls[0]
    const spanDays =
      (options!.endDate!.getTime() - options!.startDate!.getTime()) / (24 * 60 * 60 * 1000)
    expect(spanDays).toBeGreaterThan(90)
    expect(options!.limit).toBeUndefined()
  })

  it('rejects invalid dates', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        query: {
          startDate: 'not-a-date',
          endDate: '2026-07-29'
        }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Invalid startDate'
    })

    expect(wellnessRepository.getForUser).not.toHaveBeenCalled()
  })

  it('rejects inverted ranges', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        query: {
          startDate: '2026-07-29',
          endDate: '2026-01-01'
        }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'startDate must be on or before endDate'
    })
  })

  it('rejects when only one bound is provided', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        query: { startDate: '2026-01-01' }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Both startDate and endDate are required when specifying a custom range'
    })
  })

  it('rejects ranges beyond the max span', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        query: {
          startDate: '2010-01-01T00:00:00.000Z',
          endDate: '2026-07-29T00:00:00.000Z'
        }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Date range cannot exceed 3660 days'
    })
  })

  it('attaches llm usage feedback when present', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.llmUsage.findMany).mockResolvedValue([
      {
        id: 'usage-1',
        entityId: 'w-1',
        feedback: 'up',
        feedbackText: 'helpful'
      }
    ] as any)

    const result = await handler({
      query: {
        startDate: '2026-01-01',
        endDate: '2026-01-31'
      }
    } as any)

    expect(result).toEqual([
      expect.objectContaining({
        id: 'w-1',
        llmUsageId: 'usage-1',
        feedback: 'up',
        feedbackText: 'helpful'
      })
    ])
  })
})
