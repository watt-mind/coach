import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { sent, sendEmail, readAiCosts } = vi.hoisted(() => ({
  sent: [] as { action: string; resourceId: string }[],
  sendEmail: vi.fn(),
  readAiCosts: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { log: vi.fn() },
  task: (definition: any) => definition
}))
vi.mock('../../../server/utils/email', () => ({ sendEmail }))
vi.mock('../../../server/utils/ai-cost-report', () => ({
  readAiCosts,
  formatAiCostReport: () => ({ subject: 'AI cost', text: 'figures' })
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    auditLog: {
      findFirst: async ({ where }: any) =>
        sent.find(
          (row) =>
            row.action === where.action && (where.createdAt || row.resourceId === where.resourceId)
        ),
      create: async ({ data }: any) => sent.push(data)
    }
  }
}))

const { aiCostReportCron } = (await import('../../../trigger/ai-cost-report')) as any

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-05T05:35:00Z') })
  vi.stubEnv('AI_COST_REPORT_EMAIL', 'owner@example.com')
  vi.stubEnv('DISABLE_EMAILS', 'false')
  sent.length = 0
  sendEmail.mockReset()
  readAiCosts.mockReset().mockResolvedValue({ jumped: false })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

it('reports the previous day once, from five in the morning', async () => {
  vi.setSystemTime(new Date('2027-01-05T04:35:00Z'))
  await aiCostReportCron.run()
  expect(sendEmail).not.toHaveBeenCalled()

  vi.setSystemTime(new Date('2027-01-05T05:35:00Z'))
  await aiCostReportCron.run()
  await aiCostReportCron.run()
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(readAiCosts).toHaveBeenLastCalledWith(new Date('2027-01-05T05:35:00Z'))
  expect(readAiCosts).toHaveBeenCalledWith(new Date('2027-01-05T00:00:00Z'))
})

it('warns about a jump once, at any hour', async () => {
  vi.setSystemTime(new Date('2027-01-05T02:35:00Z'))
  readAiCosts.mockResolvedValue({ jumped: true })
  await aiCostReportCron.run()
  await aiCostReportCron.run()
  expect(sent.map((row) => row.action)).toEqual(['AI_COST_WARNING'])
  expect(sendEmail).toHaveBeenCalledTimes(1)
})

it('tries again when the email fails', async () => {
  sendEmail.mockRejectedValueOnce(new Error('unavailable'))
  await expect(aiCostReportCron.run()).rejects.toThrow('unavailable')
  await aiCostReportCron.run()
  expect(sent).toHaveLength(1)
})
