import { describe, expect, it } from 'vitest'

import {
  OPEN_PLANNED_WORKOUT_WHERE,
  attachRecommendationGuardrails,
  buildAcceptedWorkoutFields,
  buildCalendarSourceOfTruthPrompt,
  validateRecommendationAcceptanceTarget
} from '../../../../server/utils/recommendation-guardrails'

describe('recommendation guardrails', () => {
  it('excludes notes by category or type while allowing sessions with either field unset', () => {
    expect(OPEN_PLANNED_WORKOUT_WHERE).toMatchObject({
      AND: expect.arrayContaining([
        { OR: [{ category: null }, { category: { not: 'Note' } }] },
        { OR: [{ type: null }, { type: { not: 'Note' } }] }
      ])
    })
  })

  it('keeps the calendar prompt structural and language-agnostic', () => {
    const prompt = buildCalendarSourceOfTruthPrompt([
      {
        id: 'w1',
        title: 'Endurance Ride',
        type: 'Ride',
        description: 'Consistent Zone 2 ride. Focus on recovery and maintaining rhythm.'
      }
    ])

    expect(prompt).toContain(
      'Goals, athlete profile commentary, old recommendations, and event categories are NOT scheduled workouts.'
    )
    expect(prompt).toContain(
      'There is 1 planned workout listed in this prompt. Rely only on those entries when referring to what is actually booked.'
    )
  })

  it('attaches a target workout snapshot without semantic workout classification', () => {
    const analysis = attachRecommendationGuardrails(
      { recommendation: 'modify' },
      {
        id: 'w1',
        date: new Date('2026-04-08T00:00:00.000Z'),
        title: 'VO2 Max Intervals',
        type: 'Ride',
        durationSec: 5400,
        tss: 95,
        updatedAt: new Date('2026-04-06T08:00:00.000Z')
      },
      [
        {
          id: 'w1',
          date: new Date('2026-04-08T00:00:00.000Z'),
          title: 'VO2 Max Intervals',
          type: 'Ride',
          durationSec: 5400,
          tss: 95,
          updatedAt: new Date('2026-04-06T08:00:00.000Z')
        }
      ]
    ) as any

    expect(analysis.guardrails).toEqual({
      calendarSourceOfTruth: true,
      consentRequiredForWorkoutMutation: true,
      plannedWorkoutCandidateCount: 1,
      targetPlannedWorkout: {
        id: 'w1',
        date: '2026-04-08T00:00:00.000Z',
        title: 'VO2 Max Intervals',
        type: 'Ride',
        durationSec: 5400,
        tss: 95,
        updatedAt: '2026-04-06T08:00:00.000Z',
        description: null
      }
    })
  })

  it.each([
    ['rest', 'Ride', 'Rest Day'],
    ['rest', 'Rest', 'Recharge'],
    ['rest', undefined, 'Recharge'],
    ['modify', 'Rest', 'Recharge']
  ])('stores the advice to %s (%s) as the rest day it saves', (recommendation, type, title) => {
    const modifications = {
      action: 'rest',
      new_title: 'Recharge',
      new_type: type,
      new_duration_min: 45,
      new_tss: 30,
      zone_adjustments: 'Zone 1 only',
      description: 'Take it easy.'
    }
    const stored = attachRecommendationGuardrails(
      { recommendation, suggested_modifications: modifications },
      null,
      []
    ) as any
    expect(stored.suggested_modifications).toEqual({
      action: 'rest',
      new_title: title,
      new_type: 'Rest',
      new_duration_min: 0,
      new_tss: 0,
      description: 'Take it easy.'
    })
    expect(buildAcceptedWorkoutFields(stored, null)).toMatchObject({
      title,
      type: 'Rest',
      durationSec: 0,
      tss: 0,
      description: 'Take it easy.'
    })
  })

  it('keeps the details of a changed session', () => {
    const suggested_modifications = { new_type: 'Ride', new_duration_min: 45, new_tss: 30 }
    expect(
      attachRecommendationGuardrails(
        { recommendation: 'modify', suggested_modifications },
        null,
        []
      )
    ).toMatchObject({ suggested_modifications })
  })

  it('rejects acceptance when a workout changed after recommendation generation', () => {
    const result = validateRecommendationAcceptanceTarget({
      recommendationDate: new Date('2026-04-06T00:00:00.000Z'),
      activeWorkoutCountForDate: 1,
      targetSnapshot: {
        id: 'w1',
        date: '2026-04-06T00:00:00.000Z',
        title: 'Oster GRVL Tag 4: Heimreise (800hm)',
        type: 'Ride',
        durationSec: 9000,
        tss: 148,
        updatedAt: '2026-04-06T04:55:00.000Z'
      },
      currentWorkout: {
        id: 'w1',
        title: 'Oster GRVL Tag 4: Heimreise (800hm)',
        type: 'Ride',
        updatedAt: new Date('2026-04-06T05:01:10.600Z'),
        completed: false,
        completionStatus: 'PENDING',
        completedWorkouts: []
      }
    })

    expect(result).toEqual({
      ok: false,
      message:
        'That workout changed after this recommendation was generated. Refresh today’s guidance before applying changes.'
    })
  })

  const session = {
    id: 'w1',
    date: '2026-04-06T00:00:00.000Z',
    title: 'Ride',
    type: 'Ride',
    durationSec: 3600,
    tss: 50
  }
  it.each([
    ['nothing', {}, true],
    ['the title', { title: 'Mine' }, false],
    ['the day', { date: '2026-04-07T00:00:00.000Z' }, false],
    ['the load', { tss: 80 }, false],
    ['the text', { description: 'Hills' }, false],
    ['the steps', { lastStructureEditedAt: new Date('2026-04-06T05:01:00Z') }, false],
    ['earlier steps', { lastStructureEditedAt: new Date('2026-04-06T04:00:00Z') }, true]
  ])('after a later write that changed %s accepts: %s', (_name, change, ok) => {
    const stored = { ...session, updatedAt: '2026-04-06T04:55:00.000Z' }
    const accepts = (targetSnapshot: any) =>
      validateRecommendationAcceptanceTarget({
        recommendationDate: session.date,
        activeWorkoutCountForDate: 1,
        targetSnapshot,
        currentWorkout: {
          ...session,
          description: 'Easy',
          updatedAt: '2026-04-06T05:01:00.000Z',
          ...change
        }
      }).ok
    expect(accepts({ ...stored, description: 'Easy' })).toBe(ok)
    // Stored before the text was part of it, so any later write counts.
    expect(accepts(stored)).toBe(false)
  })

  it.each([
    [2, 2, true],
    [3, 2, false],
    [2, undefined, false],
    [1, undefined, true]
  ])('with %i open workouts and %s at generation accepts: %s', (now, then, ok) => {
    const result = validateRecommendationAcceptanceTarget({
      recommendationDate: new Date('2026-04-06T00:00:00.000Z'),
      activeWorkoutCountForDate: now,
      plannedWorkoutCandidateCount: then,
      targetSnapshot: {
        id: 'w1',
        date: null,
        title: null,
        type: null,
        durationSec: null,
        tss: null,
        updatedAt: null
      },
      currentWorkout: { id: 'w1' }
    })

    expect(result.ok).toBe(ok)
  })
})

describe('skipped workouts', () => {
  it('are not open for a recommendation', () => {
    expect(OPEN_PLANNED_WORKOUT_WHERE.completionStatus).toEqual({ not: 'SKIPPED' })
  })

  it('refuse an accepted recommendation', () => {
    const result = validateRecommendationAcceptanceTarget({
      recommendationDate: new Date('2026-04-08T00:00:00.000Z'),
      currentWorkout: { id: 'w1', completed: false, completionStatus: 'SKIPPED' },
      targetSnapshot: { id: 'w1' } as any,
      activeWorkoutCountForDate: 0
    })

    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('skipped') })
  })
})

describe('changes that change nothing', () => {
  const session = { id: 'p', title: 'Intervals', type: 'Run', durationSec: 3630, tss: 60.4 }

  it.each([
    {},
    {
      action: 'proceed',
      new_title: 'Intervals',
      new_type: 'Run',
      new_duration_min: 61,
      new_tss: 60
    }
  ])('are not stored with the advice: %j', (suggested_modifications) => {
    const stored = attachRecommendationGuardrails(
      { recommendation: 'proceed', suggested_modifications },
      session,
      [session]
    )
    expect(stored).not.toHaveProperty('suggested_modifications')
  })

  it('leaves those that shorten it', () => {
    const suggested_modifications = { new_duration_min: 30 }
    expect(
      attachRecommendationGuardrails(
        { recommendation: 'modify', suggested_modifications },
        session,
        [session]
      )
    ).toMatchObject({ suggested_modifications })
  })
})
