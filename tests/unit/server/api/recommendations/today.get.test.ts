import { beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import { prisma } from '../../../../../server/utils/db'
import { activityRecommendationRepository } from '../../../../../server/utils/repositories/activityRecommendationRepository'
import { isTaskRunningForUser } from '../../../../../server/utils/task-dispatcher'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn(async () => 'UTC'),
  getUserLocalDate: vi.fn(() => new Date('2026-12-24T00:00:00Z'))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { plannedWorkout: { count: vi.fn() }, llmUsage: { findFirst: vi.fn(async () => null) } }
}))
vi.mock('../../../../../server/utils/repositories/activityRecommendationRepository', () => ({
  activityRecommendationRepository: { findToday: vi.fn(), failUnfinished: vi.fn() }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ isTaskRunningForUser: vi.fn() }))

const run = vi.hoisted(() => ({ isObsolete: false }))
vi.mock('../../../../../server/utils/recommendation-inputs', () => ({
  isTodaysAdviceObsolete: async () => run.isObsolete
}))

describe('GET /api/recommendations/today', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
  })

  it.each([
    ['COMPLETED', 'rest'],
    ['PROCESSING', null],
    ['FAILED', null]
  ])('for a %s analysis answers with the advice %s', async (status, expected) => {
    vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
      id: 'rec-1',
      status,
      recommendation: 'rest',
      plannedWorkout: { category: 'Note' },
      createdAt: new Date()
    } as any)
    const { default: handler } = await import('../../../../../server/api/recommendations/today.get')

    await expect(handler({} as any)).resolves.toMatchObject({
      id: 'rec-1',
      status,
      plannedWorkout: { isNote: true },
      recommendation: expected
    })
  })

  it.each([
    ['has no run any more', 10, async () => false, 'FAILED'],
    ['is still generated', 10, async () => true, 'PROCESSING'],
    ['was just requested', 0, async () => false, 'PROCESSING'],
    [
      'cannot be checked',
      10,
      async () => {
        throw new Error('unavailable')
      },
      'PROCESSING'
    ]
  ])('reports a recommendation that %s', async (_case, ageMinutes, isRunning, status) => {
    const row = {
      id: 'rec-1',
      status: 'PROCESSING',
      createdAt: new Date(Date.now() - ageMinutes * 60_000)
    }
    vi.mocked(activityRecommendationRepository.findToday).mockImplementation(
      async () => ({ ...row }) as any
    )
    vi.mocked(activityRecommendationRepository.failUnfinished).mockImplementation(async () => {
      row.status = 'FAILED'
      return { count: 1 }
    })
    vi.mocked(isTaskRunningForUser).mockImplementation(isRunning)
    const { default: handler } = await import('../../../../../server/api/recommendations/today.get')

    await expect(handler({} as any)).resolves.toMatchObject({ status })
  })
})

it.each([0, 1])('checks advice without a target against %i open sessions', async (count) => {
  vi.mocked(requireAuth).mockResolvedValue({ id: 'athlete' } as any)
  vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(count)
  vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
    status: 'COMPLETED',
    recommendation: 'modify',
    analysisJson: { suggested_modifications: { new_type: 'Run' } }
  } as any)
  const { default: handler } = await import('../../../../../server/api/recommendations/today.get')
  expect(await handler({} as any)).toMatchObject({ canAccept: count === 0 })
})

describe('advice that no longer holds', () => {
  const show = async (recommendation: object) => {
    vi.mocked(requireAuth).mockResolvedValue({ id: 'athlete' } as any)
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(0)
    vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
      id: 'rec-1',
      status: 'COMPLETED',
      recommendation: 'modify',
      createdAt: new Date(),
      ...recommendation
    } as any)
    const { default: handler } = await import('../../../../../server/api/recommendations/today.get')
    return (handler as any)({})
  }

  it('is left out, like a day without advice', async () => {
    run.isObsolete = true
    try {
      expect(await show({})).toBeNull()
      // Whoever waits for new advice still sees that it is on its way.
      expect(await show({ status: 'PROCESSING' })).toMatchObject({ status: 'PROCESSING' })
    } finally {
      run.isObsolete = false
    }
  })

  it('offers no change of a session that is done', async () => {
    ;(prisma.plannedWorkout as any).findFirst = vi.fn(async () => ({
      id: 'ride',
      completedWorkouts: [{ id: 'recording' }]
    }))
    const shown = await show({
      analysisJson: {
        suggested_modifications: { new_duration_min: 45 },
        guardrails: { targetPlannedWorkout: { id: 'ride' } }
      }
    })
    expect(shown.canAccept).toBe(false)
    expect(shown.analysisJson.suggested_modifications).toBeUndefined()
  })

  it('is left out once it is dismissed', async () => {
    expect(await show({ status: 'DISMISSED' })).toBeNull()
  })

  it.each([
    ['empty changes', { recommendation: 'modify', suggested_modifications: {} }],
    [
      'rest whose session is gone',
      { recommendation: 'rest', suggested_modifications: { new_type: 'Rest' } }
    ]
  ])('offers nothing to accept for %s', async (_name, { recommendation, ...changes }) => {
    const guardrails = { targetPlannedWorkout: { id: 'gone' } }
    ;(prisma.plannedWorkout as any).findFirst = vi.fn(async () => null)
    const shown = await show({ recommendation, analysisJson: { ...changes, guardrails } })
    expect(shown).toMatchObject({ recommendation, canAccept: false })
    expect(shown.analysisJson.suggested_modifications).toBeUndefined()
  })
})
