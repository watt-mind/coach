import { describe, expect, it } from 'vitest'
import { buildDefaultCoachPublicProfile } from '../../../../shared/public-presence'
import {
  buildFeaturedPublicPlanPreview,
  buildPublicPlanDetail,
  getPublicAuthorSummary
} from '../../../../server/utils/public-plan-response'

import { firstFreePlanSlug } from '../../../../server/utils/public-plans'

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

describe('buildPublicPlanDetail', () => {
  it('returns only the public fields of a workout', () => {
    const shown = {
      id: 'w',
      title: 'Tempo',
      type: 'Run',
      dayIndex: 1,
      durationSec: 3600,
      tss: 50,
      date: '2026-01-06',
      structuredWorkout: { steps: [] }
    }
    const plan: any = makePlan('FREE')
    plan.blocks[0].weeks = [
      {
        id: 'week-1',
        weekNumber: 1,
        tssTarget: 300,
        workouts: [
          {
            ...shown,
            userId: 'owner',
            rawJson: {},
            syncError: 'x',
            lastGenerationContext: {},
            shareToken: 'token',
            future: 'x'
          }
        ]
      }
    ]
    const [block] = JSON.parse(JSON.stringify(buildPublicPlanDetail(plan, 'full'))).blocks
    expect(block.weeks).toEqual([
      { id: 'week-1', weekNumber: 1, tssTarget: 300, workouts: [shown] }
    ])
  })

  it('shows a moved workout of an active plan on its new weekday (CW-1441)', () => {
    const plan: any = makePlan('FREE')
    // Monday's run was moved to Wednesday, behind Tuesday's
    plan.blocks[0].weeks[0].workouts = [
      { id: 'moved', dayIndex: 0, date: new Date('2027-01-06') },
      { id: 'tuesday', dayIndex: 1, date: new Date('2027-01-05') }
    ]
    const days = (isTemplate: boolean) =>
      buildPublicPlanDetail({ ...plan, isTemplate }, 'full').blocks[0].weeks[0].workouts.map(
        (workout: any) => [workout.id, workout.dayIndex]
      )

    expect(days(false)).toEqual([
      ['tuesday', 1],
      ['moved', 2]
    ])
    expect(days(true)).toEqual([
      ['moved', 0],
      ['tuesday', 1]
    ])
  })

  it.each(['PRIVATE', 'TEAM'] as const)(
    'returns only sample weeks for %s plans in preview mode',
    (visibility) => {
      const withSamples: any = { ...makePlan('RESTRICTED', ['week-2']), visibility }
      const detail = buildPublicPlanDetail(withSamples, 'preview')
      expect(detail.fullAccess).toBe(false)
      expect(detail.previewMode).toBe(true)
      expect(detail.blocks.flatMap((b: any) => b.weeks.map((w: any) => w.id))).toEqual(['week-2'])

      const withoutSamples: any = { ...makePlan('RESTRICTED', []), visibility }
      const emptyPreview = buildPublicPlanDetail(withoutSamples, 'preview')
      expect(emptyPreview.id).toBe('plan-1')
      expect(emptyPreview.name).toBe('Plan')
      expect(emptyPreview.blocks).toEqual([])
    }
  )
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

  it('gives only web and mail links', () => {
    const coachPublicPage = buildDefaultCoachPublicProfile()
    Object.assign(coachPublicPage.settings, {
      websiteUrl: 'ftp://coach.example',
      socialLinks: [
        { label: 'Blog', url: 'https://coach.example' },
        { label: 'Files', url: 'ftp://coach.example' }
      ]
    })
    const author = {
      id: 'u',
      name: 'Coach A',
      visibility: 'Public',
      coachProfileEnabled: true,
      coachProfileSlug: 'coach-a',
      coachPublicPage
    }
    expect(getPublicAuthorSummary(author)).toMatchObject({
      websiteUrl: null,
      socialLinks: [{ label: 'Blog' }]
    })
  })
})
it('reserves subtype names when assigning publication slugs', () => {
  expect(firstFreePlanSlug('marathon', ['marathon-2'])).toBe('marathon-3')
})

describe('buildPublicPlanDetail weekdays and thresholds', () => {
  const detail = (isTemplate: boolean, workout: Record<string, unknown>) => {
    const plan: any = { ...makePlan('FREE'), isTemplate }
    plan.blocks[0].weeks = [{ id: 'week-1', weekNumber: 1, workouts: [workout] }]
    return buildPublicPlanDetail(plan, 'full').blocks[0]!.weeks[0]!.workouts[0] as any
  }

  it('gives a template workout its weekday, not the placeholder date', () => {
    // 1 January 1970 was a Thursday
    const shown = detail(true, { id: 'w', dayIndex: 0, date: new Date(0) })
    expect(shown).toMatchObject({ dayIndex: 0, date: null })
  })

  it('takes the weekday of a plan on the calendar from the date', () => {
    const date = new Date('2026-03-18T00:00:00Z')
    expect(detail(false, { id: 'w', dayIndex: 0, date })).toMatchObject({ dayIndex: 2, date })
  })

  it('shares the thresholds that the targets need, and nothing else of the settings', () => {
    const shown = detail(true, {
      id: 'w',
      dayIndex: 0,
      lastGenerationSettingsSnapshot: { thresholds: { ftp: 250, lthr: 170 }, zones: {} },
      structuredWorkout: {
        steps: [{ steps: [{ durationSeconds: 60, power: { value: 100, units: 'w' } }] }]
      }
    })
    expect(shown.chartThresholds).toEqual({ ftp: 250 })
    expect(shown).not.toHaveProperty('lastGenerationSettingsSnapshot')
  })

  it('keeps the thresholds back when the targets are shares of them', () => {
    const shown = detail(true, {
      id: 'w',
      type: 'Ride',
      dayIndex: 0,
      lastGenerationSettingsSnapshot: { thresholds: { ftp: 250, lthr: 170, thresholdPace: 4 } },
      structuredWorkout: {
        steps: [
          { distance: 1000, power: { value: 0.8, units: '%' } },
          { durationSeconds: 60, heartRate: { value: 0.8, units: 'LTHR' } }
        ]
      }
    })
    expect(shown).not.toHaveProperty('chartThresholds')
  })
})

it('shows a moved workout on the same day in the featured week and plan detail', () => {
  const plan: any = makePlan('FREE', ['week-1'])
  plan.isTemplate = false
  plan.blocks[0].weeks[0].workouts[0].date = '2026-01-11'
  const sample = buildFeaturedPublicPlanPreview(plan).sampleWeeks[0]!
  expect(sample.workouts[0].dayIndex).toBe(6)
  expect(buildPublicPlanDetail(plan).blocks[0].weeks[0].workouts[0].dayIndex).toBe(6)
})
