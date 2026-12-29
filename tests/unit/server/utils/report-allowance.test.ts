import { beforeEach, describe, expect, it, vi } from 'vitest'
import { failReportAttempt, startReportAttempt } from '../../../../server/utils/analysis-run'
import { checkQuota } from '../../../../server/utils/quotas/engine'
import { createReportWithinAllowance } from '../../../../server/utils/quotas/report-allowance'

/** Reports and usage of one free athlete in memory. Locking the user waits for the last holder. */
const { state, prisma } = vi.hoisted(() => {
  const state = {
    reports: [] as any[],
    usage: [] as any[],
    automatic: [] as string[],
    isLocked: false
  }
  let lock = Promise.resolve()
  const tick = () => new Promise((resolve) => setTimeout(resolve, 1))
  const isPlainCustom = (report: any) => report.type === 'CUSTOM' && !report.templateId
  const counted = () => state.usage.filter((usage) => usage.counted)

  const client: any = {
    user: { findUnique: async () => ({ subscriptionTier: 'FREE', timezone: 'UTC' }) },
    partnerCampaignRedemption: { findFirst: async () => null },
    quotaDenial: { create: async () => ({}) },
    report: {
      findUnique: async ({ where }: any) =>
        state.reports.find((report) => report.id === where.id) ?? null,
      findMany: async ({ where }: any) => {
        await tick()
        return state.reports.filter(
          (report) =>
            where.status.in.includes(report.status) &&
            report.updatedAt >= where.updatedAt.gte &&
            (where.NOT
              ? !isPlainCustom(report) && report.type !== where.type.not
              : isPlainCustom(report))
        )
      },
      create: async ({ data }: any) => {
        await tick()
        const report = { id: `r${state.reports.length + 1}`, updatedAt: new Date(), ...data }
        state.reports.push(report)
        return report
      },
      update: async ({ where, data }: any) =>
        Object.assign(
          state.reports.find((report) => report.id === where.id)!,
          data
        ),
      updateMany: async ({ where, data }: any) => {
        const found = state.reports.filter(
          (report) => report.id === where.id && report.status !== where.status.not
        )
        found.forEach((report) => Object.assign(report, data))
        return { count: found.length }
      }
    },
    auditLog: {
      findMany: async () => state.automatic.map((resourceId) => ({ resourceId }))
    },
    llmUsage: {
      count: async () => state.usage.filter((usage) => usage.errorType).length,
      findMany: async ({ where }: any) =>
        counted().filter((usage) =>
          [where.entityId.in ?? where.entityId].flat().includes(usage.entityId)
        ),
      updateMany: async ({ where, data }: any) =>
        Object.assign(
          state.usage.find((usage) => usage.id === where.id)!,
          data
        )
    }
  }
  const usedBy = (operations: string[]) =>
    counted().filter((usage) => operations.includes(usage.operation)).length
  client.$queryRaw = async (_sql: any, _userId: string, operations: string[]) => [
    { count: usedBy(operations), firstUsedAt: new Date() }
  ]
  const prisma = {
    ...client,
    $transaction: async (run: any) => {
      let release = () => {}
      const $queryRaw = async (sql: TemplateStringsArray, ...values: any[]) => {
        if (!sql.join('').includes('FOR NO KEY UPDATE')) return client.$queryRaw(sql, ...values)
        const previous = lock
        lock = new Promise((resolve) => (release = resolve))
        await previous
        state.isLocked = true
      }
      try {
        return await run({ ...client, $queryRaw })
      } finally {
        state.isLocked = false
        release()
      }
    }
  }
  return { state, prisma }
})
vi.mock('../../../../server/utils/db', () => ({ prisma }))
const { activeTags } = vi.hoisted(() => ({ activeTags: new Set<string>() }))
vi.mock('../../../../server/utils/task-dispatcher', () => ({
  findActiveRunTags: async (_userId: string, tags: string[]) => {
    // The queue can answer later than the transaction may last
    if (state.isLocked) throw new Error('Transaction expired')
    return new Set(tags.filter((tag) => activeTags.has(tag)))
  }
}))
vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))

const CUSTOM = 'custom_report_generation'
const UNIFIED = 'unified_report_generation'
const request = (
  operation: typeof CUSTOM | typeof UNIFIED = CUSTOM,
  requestId?: string,
  userId = 'u1'
) =>
  createReportWithinAllowance(
    {
      userId,
      type: operation === CUSTOM ? 'CUSTOM' : 'TEMPLATE',
      templateId: operation === CUSTOM ? undefined : 't1',
      status: 'PENDING',
      dateRangeStart: new Date(),
      dateRangeEnd: new Date()
    },
    operation,
    undefined,
    requestId
  )
/** The model answered for a report. */
const answer = (entityId: string, operation = CUSTOM) =>
  state.usage.push({
    id: `u${state.usage.length}`,
    userId: 'u1',
    operation,
    entityId,
    counted: true
  })
const attempt = (attemptNumber: number) => ({ attemptNumber, maxAttempts: 3 })
const unsaved = new Error('database unavailable')

describe('report allowance of a free athlete: one a month', () => {
  beforeEach(() => {
    state.reports = []
    state.usage = []
    state.automatic = []
    activeTags.clear()
  })

  it('stays held by a report whose run still waits after an hour', async () => {
    const { id } = await request()
    state.reports[0].updatedAt = new Date(Date.now() - 61 * 60 * 1000)
    activeTags.add(`report:${id}`)

    await expect(request()).rejects.toMatchObject({ statusCode: 429 })
  })

  it.each([CUSTOM, UNIFIED] as const)('starts one of two simultaneous reports: %s', async (op) => {
    const results = await Promise.allSettled([request(op), request(op)])

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    const refused = results.find((result) => result.status === 'rejected') as PromiseRejectedResult
    expect(refused.reason).toMatchObject({ statusCode: 429 })
    expect(state.reports).toHaveLength(1)
  })

  it('gives overlapping and later repeats of a request its report (CW-1514)', async () => {
    const results = await Promise.all([request(CUSTOM, 'a'), request(CUSTOM, 'a')])
    results.push(await request(CUSTOM, 'a'))

    expect(results.map(({ repeated }) => repeated)).toEqual([false, true, true])
    expect(new Set(results.map(({ id }) => id)).size).toBe(1)
    expect(state.reports).toHaveLength(1)
    await expect(request(CUSTOM, 'b')).rejects.toMatchObject({ statusCode: 429 })
  })

  it('starts another report when the one of the request failed', async () => {
    const first = await request(CUSTOM, 'a')
    state.reports[0].status = 'FAILED'
    const second = await request(CUSTOM, 'a')
    expect(second).toMatchObject({ repeated: false })
    expect(second.id).not.toBe(first.id)
    await expect(request(CUSTOM, 'a')).resolves.toMatchObject({ id: second.id, repeated: true })
  })

  it('never gives the report of another athlete', async () => {
    const { id } = await request(CUSTOM, 'a')
    const other = await request(UNIFIED, 'a', 'u2')
    expect(other).toMatchObject({ repeated: false })
    expect(other.id).not.toBe(id)
  })

  it('keeps the allowances of custom and other reports apart', async () => {
    await request(CUSTOM)
    await expect(request(UNIFIED)).resolves.toBeTruthy()
  })

  it('is not held by automatic, failed or lost reports', async () => {
    const active = { type: 'WEEKLY_ANALYSIS', status: 'PENDING', updatedAt: new Date() }
    state.reports = [
      { ...active, id: 'automatic' },
      { ...active, id: 'failed', status: 'FAILED' },
      { ...active, id: 'lost', updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) },
      { ...active, id: 'profile', type: 'ATHLETE_PROFILE' }
    ]
    state.automatic = ['automatic']

    await expect(request(UNIFIED)).resolves.toBeTruthy()
  })

  it('gives a failed save back, so that the next attempt fits and is counted once', async () => {
    const { id } = await request()
    answer(id)
    await failReportAttempt(id, unsaved, attempt(1))

    await expect(checkQuota('u1', CUSTOM)).resolves.toMatchObject({ used: 0 })
    // Until then the unfinished report holds the unit
    await expect(request()).rejects.toMatchObject({ statusCode: 429 })

    answer(id)
    state.reports[0].status = 'COMPLETED'
    expect(state.usage.filter((usage) => usage.counted)).toHaveLength(1)
    await expect(request()).rejects.toMatchObject({ statusCode: 429 })
  })

  it('is free again after the last attempt has failed', async () => {
    const { id } = await request()
    answer(id)
    await failReportAttempt(id, unsaved, attempt(3))

    expect(state.reports[0].status).toBe('FAILED')
    await expect(request()).resolves.toBeTruthy()
  })

  it('gives back what an attempt took that died with its worker', async () => {
    const { id } = await request()
    answer(id)

    await expect(startReportAttempt(id, { ...attempt(1), isRestart: true })).resolves.toMatchObject(
      { where: { id, status: 'PROCESSING', updatedAt: expect.any(Date) } }
    )

    expect(state.usage[0].counted).toBe(false)
  })
})
