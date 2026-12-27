import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  sanitizeSharedNutrition,
  sanitizeSharedPlannedWorkout,
  sanitizeSharedWorkout
} from '../../../../server/utils/share-response'

describe('share-response sanitizers', () => {
  it('strips internal nutrition fields', () => {
    const result = sanitizeSharedNutrition({
      id: 'nutrition-1',
      userId: 'user-1',
      date: '2026-07-08',
      calories: 2200,
      rawJson: { secret: true },
      sourcePrecedence: 'manual',
      isChainValid: true,
      startingGlycogenPercentage: 80,
      startingFluidDeficit: 0,
      endingGlycogenPercentage: 70,
      endingFluidDeficit: 1,
      isManualLock: false,
      notes: 'private note',
      notesUpdatedAt: '2026-07-08',
      feedback: 'thumbs_up',
      feedbackText: 'private feedback'
    })

    expect(result).toEqual({
      id: 'nutrition-1',
      date: '2026-07-08',
      calories: 2200
    })
  })

  it('strips planned workout structure in preview mode', () => {
    const result = sanitizeSharedPlannedWorkout(
      {
        id: 'planned-1',
        userId: 'user-1',
        title: 'Tempo Run',
        description: 'Detailed coach notes',
        structuredWorkout: { steps: [{ duration: 600 }] },
        durationSec: 3600
      },
      'PREVIEW'
    )

    expect(result).toEqual({
      id: 'planned-1',
      title: 'Tempo Run',
      durationSec: 3600,
      previewMode: true
    })
  })

  it('keeps planned workout structure in full mode', () => {
    const structuredWorkout = { steps: [{ duration: 600 }] }
    const result = sanitizeSharedPlannedWorkout(
      {
        id: 'planned-1',
        userId: 'user-1',
        title: 'Tempo Run',
        structuredWorkout
      },
      'FULL'
    )

    expect(result).toEqual({
      id: 'planned-1',
      title: 'Tempo Run',
      structuredWorkout
    })
  })
})

describe('sanitizeSharedWorkout', () => {
  // The names after `workout.` and `w.` on the share page, so a new use cannot be forgotten here.
  const page = readFileSync('app/pages/share/workouts/[token].vue', 'utf8')
  const pageFields = [
    ...new Set(
      [...page.matchAll(/\b(?:workout(?:\.value)?|w)\??\.(?!value\b)(\w+)/g)].map((m) => m[1]!)
    )
  ]
  const relations = ['user', 'oauthApp', 'plannedWorkout', 'planAdherence']

  it('keeps every field the shared workout page reads', () => {
    expect(pageFields).toEqual(
      expect.arrayContaining(['title', 'lrBalance', 'trainer', 'hasStreams'])
    )
    const workout = Object.fromEntries(
      pageFields.map((field) => [field, relations.includes(field) ? {} : `value of ${field}`])
    )
    // Not stored, but worked out from the status, which stays private
    const analysisOutdated = true
    expect(
      sanitizeSharedWorkout({ ...workout, streams: { time: [1] }, aiAnalysisStatus: 'OUTDATED' })
    ).toEqual({ ...workout, hasVelocity: false, hasStreams: true, analysisOutdated })
    expect(sanitizeSharedWorkout({ ...workout, streams: null })).toMatchObject({
      hasVelocity: false,
      hasStreams: false
    })
  })

  it('marks an assessment of an earlier version of the workout', () => {
    const analysis = { aiAnalysisJson: { scores: { overall: 8 } }, title: 'Ride' }

    const outdated = { ...analysis, aiAnalysisStatus: 'OUTDATED', overallScore: null }
    expect(sanitizeSharedWorkout(outdated)).toMatchObject({ ...analysis, analysisOutdated: true })
    const current = { ...analysis, aiAnalysisStatus: 'COMPLETED', overallScore: 8 }
    expect(sanitizeSharedWorkout(current)).toMatchObject(analysis)
    expect(sanitizeSharedWorkout(current)).not.toHaveProperty('analysisOutdated')
  })

  it('hides the stored error of a failed comparison', () => {
    const planAdherence = {
      analysisStatus: 'FAILED',
      summary: 'Analysis failed: connection refused',
      overallScore: 90
    }
    expect(sanitizeSharedWorkout({ planAdherence })).toMatchObject({ planAdherence: null })
  })

  it('tells whether there are speed readings, without sharing them here', () => {
    const share = (streams: object) => sanitizeSharedWorkout({ streams })
    expect(share({ hasVelocity: true, velocity: [3.2] })).toEqual({
      hasStreams: true,
      hasVelocity: true
    })
    expect(share({ hasVelocity: false })).toMatchObject({ hasVelocity: false })
  })

  it('drops private and unknown fields on every level', () => {
    const extra = { userId: 'u', email: 'e', rawJson: {}, notes: 'n', latlng: [], future: 'x' }
    expect(
      sanitizeSharedWorkout({
        ...extra,
        id: 'w',
        externalId: 'x',
        summaryPolyline: 'x',
        feedbackText: 'x',
        user: { ...extra, name: 'Runner', image: null },
        oauthApp: { ...extra, name: 'App', sourceName: 'Watch' },
        plannedWorkout: null,
        planAdherence: { ...extra, overallScore: 90 },
        streams: { ...extra, time: [0], watts: [100], heartrate: [120], hrZoneTimes: [1] }
      })
    ).toEqual({
      id: 'w',
      user: { name: 'Runner', image: null },
      oauthApp: { name: 'App', sourceName: 'Watch' },
      plannedWorkout: null,
      planAdherence: { overallScore: 90 },
      hasVelocity: false,
      hasStreams: true
    })
  })
})

describe('sanitizeSharedPlannedWorkout allowlist (CW-821)', () => {
  const secret = 'private-sentinel'
  // Every level carries private columns and one that does not exist yet.
  const extra = {
    userId: secret,
    coachNotes: secret,
    athleteNotes: secret,
    customInstructions: secret,
    rawJson: { secret },
    createdFromSettingsSnapshot: { secret },
    lastGenerationSettingsSnapshot: { secret },
    lastGenerationContext: { secret },
    aiContext: secret,
    futureColumn: secret
  }
  const workout = {
    ...extra,
    id: 'planned-1',
    title: 'Tempo Run',
    description: 'Run steady',
    structuredWorkout: { steps: [] },
    shareToken: 'token',
    trainingWeek: {
      ...extra,
      weekNumber: 3,
      focus: 'Threshold',
      block: {
        ...extra,
        name: 'Build',
        primaryFocus: 'Speed',
        plan: { ...extra, goal: { ...extra, title: 'Spring 10k', description: secret } }
      }
    }
  }
  const context = {
    weekNumber: 3,
    focus: 'Threshold',
    block: { name: 'Build', primaryFocus: 'Speed', plan: { goal: { title: 'Spring 10k' } } }
  }

  it('returns only the allowed fields in full mode', () => {
    expect(sanitizeSharedPlannedWorkout(workout, 'FULL')).toStrictEqual({
      id: 'planned-1',
      title: 'Tempo Run',
      description: 'Run steady',
      structuredWorkout: { steps: [] },
      shareToken: 'token',
      trainingWeek: context
    })
  })

  it('returns only the allowed fields in preview mode', () => {
    expect(sanitizeSharedPlannedWorkout(workout, 'PREVIEW')).toStrictEqual({
      id: 'planned-1',
      title: 'Tempo Run',
      trainingWeek: context,
      previewMode: true
    })
  })
})

describe('sanitizeSharedWorkout and analyses of older data (CW-1301)', () => {
  it.each([
    ['OUTDATED', true],
    ['COMPLETED', undefined]
  ])('%s', (aiAnalysisStatus, analysisOutdated) => {
    const shared = sanitizeSharedWorkout({ id: 'w', aiAnalysisJson: {}, aiAnalysisStatus })
    expect(shared).toEqual({
      id: 'w',
      hasStreams: false,
      hasVelocity: false,
      aiAnalysisJson: {},
      ...(analysisOutdated && { analysisOutdated })
    })
  })
})

describe('sanitizeSharedWorkout athlete time zone', () => {
  it('keeps the zone of the athlete, so that the start time reads the same to every visitor', () => {
    const shared = sanitizeSharedWorkout({
      user: { timezone: 'Pacific/Honolulu', email: 'a@example.com' }
    })
    expect(shared.user).toEqual({ timezone: 'Pacific/Honolulu' })
  })
})
