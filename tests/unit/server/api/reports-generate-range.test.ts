import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { create, findReport, dispatch, findFirstTemplate, findWorkouts, findNutrition } = vi.hoisted(
  () => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('defineRouteMeta', () => {})
    vi.stubGlobal('readBody', async (event: any) => event.body)
    vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
    return {
      create: vi.fn(async ({ data }: any) => ({ id: 'report-1', ...data })),
      findReport: vi.fn(async (_args: any): Promise<any> => null),
      dispatch: vi.fn(async (..._args: any[]) => ({ id: 'run-1' })),
      findWorkouts: vi.fn(async (_args: any) => [{ id: 'workout-1' }]),
      findNutrition: vi.fn(async (_args: any) => [{ id: 'nutrition-1' }]),
      findFirstTemplate: vi.fn(
        async (_args: any): Promise<{ id: string; [key: string]: any } | null> => ({
          id: 'tpl-ok'
        })
      )
    }
  }
)
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.mock('../../../../server/utils/db', () => {
  const prisma = {
    $queryRaw: vi.fn(),
    $transaction: (run: any) => run(prisma),
    report: { create, findUnique: findReport, findMany: async () => [] },
    workout: { findMany: findWorkouts },
    nutrition: { findMany: findNutrition },
    reportTemplate: { findFirst: findFirstTemplate }
  }
  return { prisma }
})
vi.mock('../../../../server/utils/date', async (original) => ({
  ...(await original<typeof import('../../../../server/utils/date')>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))
vi.mock('../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: dispatch
}))
vi.mock('../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))

describe('custom report of the last N days', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-25T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('counts today as one of them', async () => {
    const { default: handler } = await import('../../../../server/api/reports/generate.post')

    await handler({
      body: { type: 'CUSTOM', config: { dataType: 'workouts', timeframeType: 'days', days: 1 } }
    } as any)

    expect(create.mock.calls[0]![0].data.dateRangeStart).toEqual(new Date('2026-12-25T00:00:00Z'))
  })

  it.each([
    ['CUSTOM', undefined, 'generate-custom-report'],
    ['TEMPLATE', 'tpl-ok', 'generate-report'],
    ['LAST_3_NUTRITION', undefined, 'analyze-last-3-nutrition'],
    ['LAST_7_NUTRITION', undefined, 'analyze-last-7-nutrition']
  ])('hands the time zone of a %s request to its job (CW-1508)', async (type, templateId, task) => {
    dispatch.mockClear()
    create.mockClear()
    const { default: handler } = await import('../../../../server/api/reports/generate.post')
    const config = { dataType: 'workouts', timeframeType: 'days', days: 1 }

    await handler({ body: { type, templateId, ...(type === 'CUSTOM' && { config }) } } as any)

    expect(dispatch.mock.calls[0]!.slice(0, 2)).toEqual([
      task,
      expect.objectContaining({ timezone: 'UTC' })
    ])
    if (type === 'CUSTOM') {
      expect(create.mock.calls[0]![0].data.analysisJson).toEqual({
        _customConfig: config,
        timezone: 'UTC'
      })
    }
  })

  it('makes the weekly report for a request without a body (CW-1619)', async () => {
    dispatch.mockClear()
    const { default: handler } = await import('../../../../server/api/reports/generate.post')
    const answer = await handler({ body: undefined } as any)
    expect(answer).toMatchObject({ success: true, reportId: 'report-1' })
    expect(dispatch).toHaveBeenCalledOnce()
  })

  it('answers a repeated request with its report, also without allowance left (CW-1514)', async () => {
    const { default: handler } = await import('../../../../server/api/reports/generate.post')
    const { assertQuotaAllowed } = await import('../../../../server/utils/quotas/http')
    const config = { dataType: 'workouts', timeframeType: 'days', days: 1 }
    const requestId = '11111111-1111-4111-8111-111111111111'
    const post = (id?: unknown) =>
      handler({ body: { type: 'CUSTOM', config, requestId: id } } as any) as Promise<any>
    dispatch.mockClear()
    create.mockClear()

    await post(requestId)
    const { id } = create.mock.calls[0]![0].data
    findReport.mockImplementation(async ({ where }) =>
      where.id === id ? { id, type: 'CUSTOM', status: 'PROCESSING' } : null
    )
    vi.mocked(assertQuotaAllowed).mockRejectedValueOnce(new Error('quota'))
    await expect(post(requestId)).resolves.toMatchObject({ success: true, reportId: id })
    expect(create).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledTimes(1)

    vi.mocked(assertQuotaAllowed).mockReset()
    await expect(post('x')).rejects.toMatchObject({ statusCode: 400 })
    await post(null)
    expect(create.mock.calls[1]![0].data).not.toHaveProperty('id')
  })

  it('queues the job of a saved report that never got one, once (CW-1514)', async () => {
    const { default: handler } = await import('../../../../server/api/reports/generate.post')
    const config = { dataType: 'workouts', timeframeType: 'days', days: 1 }
    const requestId = '22222222-2222-4222-8222-222222222222'
    const post = () => handler({ body: { type: 'CUSTOM', config, requestId } } as any)
    dispatch.mockClear()
    create.mockClear()
    findReport.mockResolvedValue(null)
    await post()
    const report = create.mock.calls[0]![0].data
    findReport.mockResolvedValue(report)

    await expect(post()).resolves.toMatchObject({ success: true, reportId: report.id })

    expect(create).toHaveBeenCalledTimes(1)
    // The same key, so that the queue keeps one job when the first request did queue it
    expect(dispatch).toHaveBeenCalledTimes(2)
    expect(dispatch.mock.calls[1]).toEqual(dispatch.mock.calls[0])
    expect(dispatch.mock.calls[1]).toEqual([
      'generate-custom-report',
      { userId: 'user-1', reportId: report.id, timezone: 'UTC', config },
      expect.objectContaining({ idempotencyKey: `report:${report.id}` })
    ])
    findReport.mockResolvedValue(null)
  })

  it('reaches to the end of today, where a workout logged without a time may lie', async () => {
    vi.setSystemTime(new Date('2026-12-25T09:00:00Z'))
    create.mockClear()
    findWorkouts.mockClear()
    const { default: handler } = await import('../../../../server/api/reports/generate.post')

    await handler({
      body: { type: 'CUSTOM', config: { dataType: 'workouts', timeframeType: 'days', days: 1 } }
    } as any)

    const end = new Date('2026-12-25T23:59:59.999Z')
    expect(findWorkouts.mock.calls[0]![0].where.date.lte).toEqual(end)
    expect(create.mock.calls[0]![0].data.dateRangeEnd).toEqual(end)
  })

  it.each([
    ['LAST_3_NUTRITION', '2026-12-23T00:00:00Z'],
    ['LAST_7_NUTRITION', '2026-12-19T00:00:00Z']
  ])('starts %s with today among its days', async (type, start) => {
    create.mockClear()
    const { default: handler } = await import('../../../../server/api/reports/generate.post')

    await handler({ body: { type } } as any)

    expect(create.mock.calls[0]![0].data.dateRangeStart).toEqual(new Date(start))
  })

  it.each([
    ['CUSTOM', { dataType: 'workouts', timeframeType: 'days', days: 7 }],
    ['CUSTOM', { dataType: 'both', timeframeType: 'days', days: 7 }],
    ['LAST_7_NUTRITION', undefined]
  ])(
    'says so instead of starting a %s report on a period without records',
    async (type, config) => {
      create.mockClear()
      findWorkouts.mockResolvedValueOnce([])
      findNutrition.mockResolvedValueOnce([])
      const { default: handler } = await import('../../../../server/api/reports/generate.post')

      await expect(handler({ body: { type, config } } as any)).rejects.toMatchObject({
        statusCode: 400,
        message: 'There is nothing to analyze in this period. Choose a longer period or other data.'
      })
      expect(create).not.toHaveBeenCalled()
    }
  )

  it('does not start a template report without workouts, and reads every sport', async () => {
    create.mockClear()
    findWorkouts.mockClear().mockResolvedValueOnce([])
    findFirstTemplate.mockResolvedValueOnce({
      id: '00000000-0000-0000-0000-000000000001',
      isSystem: true,
      inputConfig: {
        sources: [
          {
            entity: 'workout',
            filter: { type: ['Ride', 'VirtualRide', 'Cycling'] },
            limit: 3
          },
          { entity: 'sport_settings' }
        ]
      },
      outputConfig: {}
    })
    const { default: handler } = await import('../../../../server/api/reports/generate.post')

    await expect(handler({ body: { type: 'LAST_3_WORKOUTS' } } as any)).rejects.toMatchObject({
      statusCode: 400
    })

    expect(findWorkouts.mock.calls[0]![0].where.type).toBeUndefined()
    expect(create).not.toHaveBeenCalled()
  })

  it('needs a nutrition day for a report on the last N of them', async () => {
    findNutrition.mockResolvedValueOnce([])
    const { default: handler } = await import('../../../../server/api/reports/generate.post')
    const config = { dataType: 'both', timeframeType: 'count', count: 2 }

    await expect(handler({ body: { type: 'CUSTOM', config } } as any)).rejects.toMatchObject({
      statusCode: 400
    })
  })

  it('rejects templates that are neither system templates nor owned by the caller', async () => {
    create.mockClear()
    findFirstTemplate.mockResolvedValueOnce(null)
    const { default: handler } = await import('../../../../server/api/reports/generate.post')

    await expect(
      handler({ body: { type: 'TEMPLATE', templateId: 'other-user-template' } } as any)
    ).rejects.toMatchObject({ statusCode: 404 })

    expect(findFirstTemplate).toHaveBeenCalledWith({
      where: {
        id: 'other-user-template',
        OR: [{ isSystem: true }, { userId: 'user-1' }]
      },
      select: { id: true, isSystem: true, inputConfig: true, outputConfig: true }
    })
    expect(create).not.toHaveBeenCalled()
  })
})
