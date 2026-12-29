import { describe, expect, it, vi } from 'vitest'

import { resolveOnboardingStatus } from '../../../../server/utils/onboarding-status'
import { LOGGED_INTAKE_WHERE } from '../../../../shared/nutrition-intake'
import { GARMIN_HISTORY_NOT_SHARED_MESSAGE } from '../../../../shared/garmin'
import { isTaskRunningForUser } from '../../../../server/utils/task-dispatcher'
import { prisma } from '../../../../server/utils/db'
import { isProviderActivelySyncing } from '../../../../server/utils/integration-sync-guard'
import { nutritionRepository } from '../../../../server/utils/repositories/nutritionRepository'
import { workoutRepository } from '../../../../server/utils/repositories/workoutRepository'
import {
  getActiveOnboardingRestart,
  hasSetupDismissedSinceRestart
} from '../../../../server/utils/onboarding-restart'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async () => ({
        currentFitnessScore: null,
        aiConsentGranted: null,
        accounts: [],
        integrations: []
      }))
    },
    report: { count: vi.fn(async () => 0), findFirst: vi.fn(async () => null) },
    goal: { findMany: vi.fn(async () => []) },
    trainingPlan: { findFirst: vi.fn(async () => null) },
    activityRecommendation: { findFirst: vi.fn() }
  }
}))
vi.mock('../../../../server/utils/date', () => ({
  getUserTimezone: async () => 'UTC',
  getStartOfDaysAgoUTC: (_timezone: string, days: number) =>
    new Date(Date.UTC(2026, 11, 25 - days)),
  getUserLocalDate: () => new Date('2026-12-25T00:00:00Z')
}))
vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { count: vi.fn(async () => 1) }
}))
vi.mock('../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { count: async () => 0 }
}))
vi.mock('../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { count: vi.fn(async () => 0) }
}))
vi.mock('../../../../server/utils/integration-sync-guard', () => ({
  PROVIDER_INGEST_TASKS: { liftosaur: 'ingest-liftosaur', strava: 'ingest-strava' },
  isProviderActivelySyncing: vi.fn(async () => true)
}))
vi.mock('../../../../server/utils/task-dispatcher', () => ({
  isTaskRunningForUser: vi.fn(async () => false)
}))
vi.mock('../../../../server/utils/onboarding-restart', () => ({
  getActiveOnboardingRestart: vi.fn(async () => null),
  hasFirstValueViewedSinceRestart: async () => false,
  hasSetupDismissedSinceRestart: vi.fn(async () => false)
}))

describe('first coaching insight', () => {
  it.each(['PROCESSING', 'FAILED', 'COMPLETED'])(
    'counts a %s recommendation only when it is finished',
    async (status) => {
      vi.mocked(prisma.activityRecommendation.findFirst).mockImplementation((async ({
        where
      }: any) => (!where.status || where.status === status ? { id: 'rec', status } : null)) as any)

      const result = await resolveOnboardingStatus('user-1')

      expect(result.hasFirstInsight).toBe(status === 'COMPLETED')
    }
  )

  it('counts a workout recorded by two apps once', async () => {
    const count = vi.spyOn(workoutRepository, 'count')

    await resolveOnboardingStatus('user-1')

    expect(count.mock.calls[0]![1]?.includeDuplicates).toBeFalsy()
  })
})

it('counts the workouts of the 30 days that the athlete profile describes', async () => {
  const count = vi.mocked(workoutRepository.count)
  count.mockClear()

  await resolveOnboardingStatus('user-1')

  expect(JSON.stringify(count.mock.calls)).toContain('2026-11-26T00:00:00.000Z')
  expect(JSON.stringify(count.mock.calls)).not.toContain('2026-11-25T00:00:00.000Z')
})

describe('setup of a new athlete', () => {
  function withIntegration(integration: Record<string, unknown>) {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      currentFitnessScore: null,
      aiConsentGranted: null,
      accounts: [],
      integrations: [{ errorMessage: null, settings: null, ...integration }]
    } as any)
    vi.mocked(workoutRepository.count).mockResolvedValue(0)
    vi.mocked(prisma.activityRecommendation.findFirst).mockResolvedValue(null)
  }

  it('does not count the empty nutrition days that a nightly job adds', async () => {
    await resolveOnboardingStatus('user-1')

    expect(nutritionRepository.count).toHaveBeenLastCalledWith('user-1', {
      where: LOGGED_INTAKE_WHERE
    })
  })

  it('follows the first provider while the worker is still queued', async () => {
    withIntegration({ provider: 'liftosaur', syncStatus: 'SUCCESS' })
    vi.mocked(isTaskRunningForUser).mockImplementation(async (task) => task === 'ingest-liftosaur')
    try {
      expect(await resolveOnboardingStatus('user-1')).toMatchObject({
        isImporting: true,
        importState: 'importing'
      })
    } finally {
      vi.mocked(isTaskRunningForUser).mockResolvedValue(false)
    }
  })
  it('follows a running import, and reports one whose job was lost as failed', async () => {
    withIntegration({ provider: 'strava', syncStatus: 'SYNCING' })
    expect(await resolveOnboardingStatus('user-1')).toMatchObject({
      isImporting: true,
      importState: 'importing',
      insightState: 'waiting'
    })

    vi.mocked(isProviderActivelySyncing).mockResolvedValueOnce(false)
    expect(await resolveOnboardingStatus('user-1')).toMatchObject({
      isImporting: false,
      importState: 'failed'
    })
  })

  it('reports a failed import only when no further attempt is queued', async () => {
    withIntegration({ provider: 'oura', syncStatus: 'FAILED' })
    expect((await resolveOnboardingStatus('user-1')).importState).toBe('importing')

    vi.mocked(isProviderActivelySyncing).mockResolvedValueOnce(false)
    expect((await resolveOnboardingStatus('user-1')).importState).toBe('failed')
  })

  it('does not hold back the first insight for a service that is over its limit', async () => {
    withIntegration({ provider: 'withings', syncStatus: 'RATE_LIMITED' })
    expect((await resolveOnboardingStatus('user-1')).isImporting).toBe(true)

    vi.mocked(workoutRepository.count).mockResolvedValue(3)
    expect((await resolveOnboardingStatus('user-1')).insightState).toBe('available')
  })

  it('waits for the history that Garmin sends by itself, but not for hours', async () => {
    const garmin = (minutesAgo: number, errorMessage: string | null = null) =>
      withIntegration({
        provider: 'garmin',
        syncStatus: 'SUCCESS',
        errorMessage,
        settings: { connectedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString() }
      })

    garmin(5)
    expect((await resolveOnboardingStatus('user-1')).importState).toBe('importing')
    vi.mocked(workoutRepository.count).mockResolvedValue(1)
    expect((await resolveOnboardingStatus('user-1')).insightState).toBe('waiting')

    garmin(45)
    expect((await resolveOnboardingStatus('user-1')).importState).toBe('empty')

    garmin(5, GARMIN_HISTORY_NOT_SHARED_MESSAGE)
    expect((await resolveOnboardingStatus('user-1')).importState).toBe('empty')
  })

  it('keeps following while the files of a finished sync are read', async () => {
    withIntegration({ provider: 'wahoo', syncStatus: 'SUCCESS' })
    vi.mocked(isTaskRunningForUser).mockImplementation(async (task) => task === 'ingest-fit-file')

    expect(await resolveOnboardingStatus('user-1')).toMatchObject({
      isImporting: true,
      insightState: 'waiting'
    })
    vi.mocked(isTaskRunningForUser).mockResolvedValue(false)
  })

  it('shows Today to an athlete without an app who has made a plan', async () => {
    withIntegration({ provider: 'telegram', syncStatus: null })
    expect((await resolveOnboardingStatus('user-1')).showFullSetupHub).toBe(true)

    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValueOnce({ id: 'plan-1' } as any)
    expect((await resolveOnboardingStatus('user-1')).showFullSetupHub).toBe(false)
  })

  it('names the services that failed also when others have delivered data', async () => {
    withIntegration({ provider: 'oura', syncStatus: 'FAILED' })
    vi.mocked(workoutRepository.count).mockResolvedValue(3)
    vi.mocked(isProviderActivelySyncing).mockResolvedValueOnce(false)

    expect(await resolveOnboardingStatus('user-1')).toMatchObject({
      importState: 'ready',
      failedProviders: ['oura']
    })
  })

  it('leads to the weekly report when that is the only insight', async () => {
    withIntegration({ provider: 'strava', syncStatus: 'SUCCESS' })
    vi.mocked(prisma.report.count).mockResolvedValueOnce(1)
    vi.mocked(prisma.report.findFirst)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'weekly' } as any)

    expect((await resolveOnboardingStatus('user-1')).insightPath).toBe('/report/weekly')
  })

  it('shows the setup page after a full restart only until the athlete moves on', async () => {
    withIntegration({ provider: 'strava', syncStatus: 'SUCCESS' })
    vi.mocked(getActiveOnboardingRestart).mockResolvedValue({
      createdAt: new Date(),
      metadata: { mode: 'full', providers: ['strava'] }
    } as any)
    const hub = async (connectLater = false) =>
      (await resolveOnboardingStatus('user-1', { connectLater })).showFullSetupHub

    expect(await hub()).toBe(true)
    expect(await hub(true)).toBe(false)

    withIntegration({ provider: 'oura', syncStatus: 'SUCCESS' })
    expect(await hub()).toBe(false)
    vi.mocked(getActiveOnboardingRestart).mockResolvedValue(null)
  })
})

it('puts a dismissed setup away without counting it as a seen insight', async () => {
  vi.mocked(prisma.activityRecommendation.findFirst).mockResolvedValue(null)
  vi.mocked(prisma.user.findUnique).mockResolvedValue({
    currentFitnessScore: null,
    aiConsentGranted: true,
    accounts: [],
    integrations: []
  } as any)
  vi.mocked(hasSetupDismissedSinceRestart).mockResolvedValueOnce(true)
  vi.mocked(workoutRepository.count).mockResolvedValue(1)
  vi.mocked(isTaskRunningForUser).mockResolvedValue(false)

  const result = await resolveOnboardingStatus('user-1')

  expect(result).toMatchObject({
    activationComplete: true,
    showCompactSetupCard: false,
    hasFirstInsight: false,
    insightState: 'available'
  })
})
