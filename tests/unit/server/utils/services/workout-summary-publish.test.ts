import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  publishWorkoutSummaryToIntervals,
  hasWorkoutSummaryBlock,
  removeWorkoutSummaryBlock,
  upsertWorkoutSummaryBlock
} from '../../../../../server/utils/services/workout-summary-publish'

const { prisma, updateDescription } = vi.hoisted(() => ({
  prisma: {
    workout: { findFirst: vi.fn(), update: vi.fn() },
    user: { findUnique: async () => ({ updateWorkoutNotesEnabled: true }) },
    integration: { findFirst: async () => ({ id: 'intervals' }) }
  },
  updateDescription: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/intervals', () => ({
  updateIntervalsActivityDescription: updateDescription
}))

describe('publishing the summary of a workout', () => {
  beforeEach(() => vi.clearAllMocks())

  /** Returns only what the query selects, as the database does. */
  const store = (state: object) =>
    prisma.workout.findFirst.mockImplementation(async ({ select }: any) => {
      const row: any = {
        id: 'w1',
        source: 'intervals',
        externalId: 'i1',
        description: null,
        aiAnalysisJson: { executive_summary: 'A steady two hours', scores: { overall: 8 } },
        ...state
      }
      return Object.fromEntries(Object.keys(select).map((key) => [key, row[key] ?? null]))
    })

  it.each(['OUTDATED', 'FAILED'])('keeps an outdated one in the app (%s)', async (status) => {
    store({ aiAnalysisStatus: status, overallScore: null })

    await expect(publishWorkoutSummaryToIntervals('w1', 'u1')).resolves.toMatchObject({
      published: false
    })
    expect(updateDescription).not.toHaveBeenCalled()
  })

  it('sends a current one', async () => {
    store({ aiAnalysisStatus: 'COMPLETED', overallScore: 8 })

    await expect(publishWorkoutSummaryToIntervals('w1', 'u1')).resolves.toEqual({ published: true })
    expect(updateDescription.mock.calls[0]![2]).toContain('A steady two hours')
  })
})

describe('workout summary publish helpers', () => {
  it('detects and removes CoachWatts summary blocks while preserving athlete notes', () => {
    const description = `CoachWatts Workout Analysis

Strong aerobic execution with good pacing.

🔗 https://CoachWatts.com - AI Endurance Coaching

Felt smooth until the final climb.`

    expect(hasWorkoutSummaryBlock(description)).toBe(true)
    expect(removeWorkoutSummaryBlock(description)).toBe('Felt smooth until the final climb.')
  })

  it('replaces an existing summary block instead of duplicating it', () => {
    const description = `CoachWatts Workout Analysis

Old summary.

🔗 https://CoachWatts.com - AI Endurance Coaching

User note.`

    const updated = upsertWorkoutSummaryBlock(description, 'New summary.')

    expect(updated).toContain('New summary.')
    expect(updated).toContain('User note.')
    expect(updated.match(/CoachWatts Workout Analysis/g)).toHaveLength(1)
  })

  it('returns false when no summary block exists', () => {
    expect(hasWorkoutSummaryBlock('Just the athlete note.')).toBe(false)
  })
})
