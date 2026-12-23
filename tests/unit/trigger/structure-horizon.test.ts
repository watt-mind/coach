import { beforeEach, describe, expect, it, vi } from 'vitest'

import { runAdjustStructuredWorkout } from '../../../trigger/adjust-structured-workout'
import { runGenerateStructuredWorkout } from '../../../trigger/generate-structured-workout'
import {
  findGrant,
  inDays,
  limitedAthletes,
  owner,
  unlimitedAthletes
} from '../mocks/structure-horizon'

const mocks = vi.hoisted(() => ({ user: vi.fn(), grant: vi.fn(), workout: vi.fn() }))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findUnique: mocks.workout },
    user: { findUnique: mocks.user },
    partnerCampaignRedemption: { findFirst: mocks.grant }
  }
}))
// The first thing both tasks do only after the limit has passed.
vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: vi.fn(async () => {
    throw new Error('Limit passed')
  }),
  buildConciseWorkoutSummary: () => '',
  buildWorkoutSummary: () => ''
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(async () => ({ ftp: 200 })) }
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../server/utils/structure-generation-run-lifecycle', () => ({
  startStructureGenerationTask: vi.fn(async () => ({ stale: false })),
  finishStructureGenerationTask: vi.fn(),
  failStructureGenerationTaskFromPayload: vi.fn()
}))

const payload = {
  plannedWorkoutId: 'workout-1',
  generatorOverride: 'legacy_json' as const,
  quotaCheckedAtEnqueue: true
}

describe.each([
  ['generate', () => runGenerateStructuredWorkout(payload)],
  ['adjust', () => runAdjustStructuredWorkout({ ...payload, adjustments: {} })]
])('28-day limit of the %s task', (_name, start) => {
  const run = (user: object, grantEndsAt: Date | null, days: number) => {
    mocks.user.mockResolvedValue(user)
    mocks.grant.mockImplementation(findGrant(grantEndsAt))
    mocks.workout.mockResolvedValue({
      id: 'workout-1',
      userId: 'user-1',
      type: 'Ride',
      title: 'Endurance ride',
      durationSec: 1800,
      date: inDays(days),
      structuredWorkout: null,
      user
    })
    return start()
  }

  beforeEach(() => vi.clearAllMocks())

  it.each(unlimitedAthletes)('passes 29 days with %s', async (_case, user, grant) => {
    await expect(run(user, grant, 29)).rejects.toThrow('Limit passed')
    expect(mocks.user).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'user-1' } }))
  })

  it.each(limitedAthletes)('stops 29 days with %s', async (_case, user, grant) => {
    await expect(run(user, grant, 29)).resolves.toMatchObject({
      success: false,
      reason: 'FREE_TIER_LIMIT'
    })
  })

  it('passes exactly 28 days on the free plan', async () => {
    await expect(run(owner(), null, 28)).rejects.toThrow('Limit passed')
  })
})
