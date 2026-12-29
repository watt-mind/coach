import { expect, it, vi } from 'vitest'
import { dailyRecommendationEmailCron } from '../../../trigger/daily-recommendation-email'

const { start, preferences } = vi.hoisted(() => ({ start: vi.fn(), preferences: vi.fn() }))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (task: unknown) => task,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => {
  const empty = { findMany: async () => [] }
  return {
    prisma: {
      emailPreference: { findMany: preferences },
      emailDelivery: empty,
      emailSuppression: empty,
      activityRecommendation: empty,
      auditLog: empty
    }
  }
})
vi.mock('../../../server/utils/recommendation-inputs', () => ({
  AUDIT_SOURCE: 'daily-recommendation-email',
  AUTO_RUN_ACTION: 'AUTO_ANALYZE_READINESS',
  FINISHED_STATUSES: ['COMPLETED', 'DISMISSED'],
  findTodaysRecommendationRun: async () => ({})
}))
vi.mock('../../../server/utils/recommendation-renewal', () => ({ startAutomaticRun: start }))
vi.mock('../../../server/utils/daily-recommendation-delivery', () => ({}))
vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

it('starts the daily briefing after a break when the only new measurement is SDNN', async () => {
  vi.useFakeTimers({ now: new Date('2027-01-03T18:00:00Z') })
  vi.stubEnv('DISABLE_EMAILS', 'false')
  vi.stubEnv('CW_DISABLE_EMAILS', '0')
  try {
    preferences.mockImplementation(({ where, select }) => {
      const measured = (filter: any) => filter.OR.some((field: any) => field.hrvSdnn?.not === null)
      if (!where.user.OR.some((clause: any) => clause.wellness && measured(clause.wellness.some)))
        return []
      return [
        {
          dailyCoach: true,
          dailyCoachDays: ['MONDAY'],
          createdAt: new Date('2026-12-01'),
          consentUpdatedAt: new Date('2026-12-02'),
          user: {
            id: 'athlete',
            timezone: 'Pacific/Auckland',
            aiAutoAnalyzeReadiness: true,
            workouts: [],
            activityRecommendations: [],
            wellness: measured(select.user.select.wellness.where) ? [{ id: 'night' }] : []
          }
        }
      ]
    })

    await (dailyRecommendationEmailCron as any).run()
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'athlete', day: '2027-01-04' })
    )
  } finally {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  }
})
