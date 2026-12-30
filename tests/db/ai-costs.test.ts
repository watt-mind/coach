import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { prisma } = await import('../../server/utils/db')
const { readAiCosts, formatAiCostReport } = await import('../../server/utils/ai-cost-report')
const { AI_CEILING_MESSAGE, resetAppCostCache } =
  await import('../../server/utils/quotas/cost-ceiling')
const { checkQuota } = await import('../../server/utils/quotas/engine')

const free = 'ai-costs-free'
const pro = 'ai-costs-pro'
const now = new Date()
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000)

const call = (userId: string, estimatedCost: number, more: Record<string, unknown> = {}) => ({
  userId,
  estimatedCost,
  provider: 'gemini',
  model: 'gemini-helium',
  operation: 'chat',
  promptTokens: 100,
  cachedTokens: 40,
  completionTokens: 10,
  success: true,
  createdAt: hoursAgo(2),
  ...more
})
const isRefused = (userId: string, operation = 'unknown_job') =>
  checkQuota(userId, operation).then(
    () => false,
    (error) => error.quotaExceeded === true && error.message === AI_CEILING_MESSAGE
  )

beforeEach(async () => {
  resetAppCostCache()
  await prisma.user.createMany({
    data: [
      { id: free, email: `${free}@example.com` },
      {
        id: pro,
        email: `${pro}@example.com`,
        subscriptionTier: 'PRO',
        subscriptionStatus: 'ACTIVE'
      }
    ]
  })
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await prisma.llmUsage.deleteMany({ where: { userId: { in: [free, pro] } } })
  await prisma.user.deleteMany({ where: { id: { in: [free, pro] } } })
})

it('stops an athlete at the ceiling of the plan, on jobs without an allowance too', async () => {
  await prisma.llmUsage.createMany({
    data: [call(free, 1.9), call(free, 5, { createdAt: hoursAgo(25) }), call(pro, 2.5)]
  })
  expect(await isRefused(free)).toBe(false)

  await prisma.llmUsage.create({ data: call(free, 0.2) })
  expect(await isRefused(free)).toBe(true)
  expect(await isRefused(pro)).toBe(false)
})

it('counts failed calls, so that a loop ends', async () => {
  const failed = Array.from({ length: 500 }, () => call(free, 0, { success: false }))
  const noCall = [
    call(free, 0, { operation: 'chat_turn_start', promptTokens: null }),
    call(free, 0, { provider: 'internal' })
  ]
  await prisma.llmUsage.createMany({ data: [...failed.slice(1), ...noCall] })
  expect(await isRefused(free)).toBe(false)

  await prisma.llmUsage.createMany({ data: failed.slice(0, 1) })
  expect(await isRefused(free)).toBe(true)
})

it('stops free athletes at the limit of the whole app and paying ones at twice as much', async () => {
  vi.stubEnv('AI_DAILY_COST_LIMIT_USD', '3')
  await prisma.llmUsage.create({ data: call(pro, 3.5) })
  expect(await isRefused(free)).toBe(true)
  expect(await isRefused(pro)).toBe(false)

  await prisma.llmUsage.create({ data: call(pro, 3) })
  resetAppCostCache()
  expect(await isRefused(pro)).toBe(true)
})

it('reports a day with its splits and compares it with the days before', async () => {
  await prisma.llmUsage.createMany({
    data: [
      call(pro, 3, { provider: 'azure', model: 'gpt-6-luna' }),
      call(free, 1, { operation: 'workout_analysis', cachedTokens: 0 }),
      call(free, 0, { success: false, promptTokens: 0, cachedTokens: 0 }),
      // Starts of turns: one with an answer of its own, one that ended early after a saved change
      call(pro, 0, { operation: 'chat_turn_start', promptTokens: null }),
      call(free, 0.5, { operation: 'chat_turn_start', promptTokens: 0, cachedTokens: 0 }),
      // Logged twice until v0.5.35
      call(pro, 3, { operation: 'chat_attempt' }),
      ...[30, 50, 80].map((hours) => call(pro, 0.5, { createdAt: hoursAgo(hours) }))
    ]
  })

  const report = await readAiCosts(now)
  expect(report.total).toMatchObject({ usd: 4.5, calls: 4, failed: 1 })
  expect(report.baselineUsd).toBe(0.5)
  expect(report.jumped).toBe(true)
  expect(report.chatCacheRatio).toBe(0.4)
  expect(report.byProvider.map(([name, { usd }]) => [name, usd])).toEqual([
    ['azure', 3],
    ['gemini', 1.5]
  ])
  expect(report.byPlan.map(([name]) => name)).toEqual(['Paying', 'Free'])
  expect(report.heavyAthletes).toEqual([{ userId: pro, usd: 3, calls: 1 }])

  const { subject, text } = formatAiCostReport(report)
  expect(subject).toMatch(/^Warning: AI cost \$4\.50 on .* \(usually \$0\.50\)$/)
  expect(text).toContain('From cache: 20% of the input, chat 40%.')
  expect(text).toContain('- workout_analysis: $1.00, 1 calls, 0% from cache')
})
