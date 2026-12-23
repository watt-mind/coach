import { describe, expect, it } from 'vitest'
import {
  buildFeaturedPublicPlanPreview,
  getPublicAuthorSummary
} from '../../../../server/utils/public-plan-response'

function makePlan(accessState: 'FREE' | 'RESTRICTED', sampleWeekIds: string[] = []) {
  return {
    id: 'plan-1',
    name: 'Plan',
    visibility: 'PUBLIC',
    accessState,
    user: { name: 'Coach' },
    sampleWeeks: sampleWeekIds.map((weekId) => ({ weekId })),
    blocks: [
      {
        order: 1,
        name: 'Base',
        type: 'BASE',
        weeks: [1, 2, 3, 4, 5].map((weekNumber) => ({
          id: `week-${weekNumber}`,
          weekNumber,
          focus: `focus-${weekNumber}`,
          workouts: [{ id: `w-${weekNumber}`, title: `title-${weekNumber}`, dayIndex: 0 }]
        }))
      }
    ]
  }
}

const weekIds = (plan: any, highlightWeekId?: string) => {
  const preview = buildFeaturedPublicPlanPreview(plan, { highlightWeekId })
  return { shown: preview.sampleWeeks.map((week) => week.id), preview }
}

describe('buildFeaturedPublicPlanPreview', () => {
  it('shows no weeks of a restricted plan that has no samples left', () => {
    const { shown, preview } = weekIds(makePlan('RESTRICTED'), 'week-3')
    expect(shown).toEqual([])
    expect(preview.highlightedSampleWeekId).toBeNull()
    expect(JSON.stringify(preview)).not.toMatch(/title-|focus-/)
  })

  it('shows only the selected weeks of a restricted plan', () => {
    const { shown, preview } = weekIds(makePlan('RESTRICTED', ['week-2', 'deleted']), 'week-3')
    expect(shown).toEqual(['week-2'])
    expect(preview.highlightedSampleWeekId).toBe('week-2')
  })

  it('falls back to the first, middle and last week of a free plan', () => {
    expect(weekIds(makePlan('FREE')).shown).toEqual(['week-1', 'week-3', 'week-5'])
  })
})

describe('getPublicAuthorSummary', () => {
  it.each([
    ['Public', true, 'coach-a'],
    ['Private', true, null],
    ['Public', false, null]
  ])('links to the coach page only when visitors can open it (%s, %s)', (visibility, on, slug) => {
    const author = {
      id: 'u',
      name: 'Coach A',
      visibility,
      coachProfileEnabled: on,
      coachProfileSlug: 'coach-a',
      publicBio: 'bio'
    }
    expect(getPublicAuthorSummary(author)).toMatchObject({
      slug,
      displayName: 'Coach A',
      bio: slug && 'bio'
    })
  })
})
