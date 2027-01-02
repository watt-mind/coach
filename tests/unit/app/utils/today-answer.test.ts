import { describe, expect, it } from 'vitest'
import { todayAnswer } from '../../../../app/utils/today-answer'

const ride = { id: 'ride', type: 'Ride', completed: false }
const doneRide = { ...ride, completed: true }
const rest = { id: 'rest', type: 'Rest', completed: false }
const advice = (recommendation: string, candidates: number, more = {}) => ({
  status: 'COMPLETED',
  recommendation,
  analysisJson: { guardrails: { plannedWorkoutCandidateCount: candidates } },
  ...more
})

describe('todayAnswer', () => {
  it('leads with the workout until the coach has decided', () => {
    expect(todayAnswer([ride], null)).toMatchObject({ lead: null, clearToTrain: true, main: ride })
    expect(todayAnswer([ride], { status: 'FAILED', recommendation: null }).lead).toBeNull()
    expect(todayAnswer([ride], advice('proceed', 1)).lead).toBe('decision')
  })

  it('does not call the athlete clear to train against the advice of the coach', () => {
    expect(todayAnswer([ride], advice('proceed', 1)).clearToTrain).toBe(true)
    expect(todayAnswer([ride], advice('rest', 1)).clearToTrain).toBe(false)
    expect(todayAnswer([ride], advice('reduce_intensity', 1)).clearToTrain).toBe(false)
  })

  it('leads with an accepted optional session instead of "no workout"', () => {
    expect(todayAnswer([], advice('proceed', 0)).lead).toBe('no_workout')
    const accepted = todayAnswer([ride], advice('proceed', 0, { userAccepted: true }))
    expect(accepted).toMatchObject({ lead: null, adviceApplies: true, main: ride })
  })

  it('keeps advice that was asked for after training, and drops the older one', () => {
    expect(todayAnswer([doneRide], advice('proceed', 1)).adviceApplies).toBe(false)
    expect(todayAnswer([doneRide], advice('proceed', 0))).toMatchObject({
      lead: 'done',
      adviceApplies: true
    })
    expect(
      todayAnswer([doneRide], advice('proceed', 0, { userAccepted: true })).adviceApplies
    ).toBe(false)
  })

  it('drops advice from before a workout that was not planned', () => {
    const ride = { ...doneRide, unplannedUntil: '2027-01-02T10:00:00Z' }
    const at = (createdAt: string) => todayAnswer([ride], advice('proceed', 0, { createdAt }))
    expect(at('2027-01-02T07:00:00Z')).toMatchObject({ lead: 'done', adviceApplies: false })
    expect(at('2027-01-02T11:00:00Z').adviceApplies).toBe(true)
  })

  it('puts training before a rest entry', () => {
    expect(todayAnswer([rest, doneRide], null)).toMatchObject({ lead: 'done', main: doneRide })
    expect(todayAnswer([rest], null)).toMatchObject({ allDone: false, main: rest })
    expect(todayAnswer([], null).main).toBeNull()
  })
})

describe('todayAnswer with a skipped workout', () => {
  const skipped = { ...ride, id: 'skipped', completionStatus: 'SKIPPED' }

  it('does not recommend it', () => {
    expect(todayAnswer([skipped], null)).toMatchObject({
      open: [],
      main: null,
      clearToTrain: false,
      allDone: false
    })
  })

  it('does not keep the day from being done', () => {
    expect(todayAnswer([skipped, doneRide], null)).toMatchObject({ lead: 'done', main: doneRide })
  })
})

describe('todayAnswer with advice about one session', () => {
  const about = (id: string, recommendation = 'proceed') =>
    advice(recommendation, 1, {
      plannedWorkoutId: id,
      analysisJson: {
        guardrails: { plannedWorkoutCandidateCount: 1, targetPlannedWorkout: { id } }
      }
    })
  const run = { id: 'run', type: 'Run', completed: false }
  const gone = { lead: null, adviceApplies: false, clearToTrain: false }

  it('drops it once the session is skipped or moved to another day', () => {
    const skipped = { ...ride, completionStatus: 'SKIPPED' }
    expect(todayAnswer([skipped], about('ride'))).toMatchObject(gone)
    expect(todayAnswer([], about('ride'))).toMatchObject(gone)
  })

  it('does not put it above the next session once its own is done', () => {
    expect(todayAnswer([doneRide, run], about('ride', 'rest'))).toMatchObject({
      lead: null,
      adviceApplies: false,
      clearToTrain: true,
      main: run
    })
    expect(todayAnswer([doneRide, run], about('run'))).toMatchObject({ lead: 'decision' })
  })

  it('keeps the advice to rest for whoever skipped or moved the session, without a change', () => {
    const skipped = { ...ride, completionStatus: 'SKIPPED' }
    const kept = { lead: 'decision', adviceApplies: true, canChangeSession: false }
    expect(todayAnswer([skipped], about('ride', 'rest'))).toMatchObject(kept)
    expect(todayAnswer([], about('ride', 'rest'))).toMatchObject(kept)
    expect(todayAnswer([skipped, run], about('ride', 'rest'))).toMatchObject({
      ...kept,
      clearToTrain: false
    })
    expect(todayAnswer([ride], about('ride', 'rest')).canChangeSession).toBe(true)
  })

  it('shows advice against the later of two sessions above that session', () => {
    expect(todayAnswer([run, ride], about('ride', 'reduce_intensity')).main).toBe(ride)
    expect(todayAnswer([run, ride], about('ride', 'proceed')).main).toBe(run)
  })

  it('keeps an accepted change to rest', () => {
    expect(todayAnswer([{ ...ride, type: 'Rest' }], about('ride', 'rest'))).toMatchObject({
      lead: 'decision',
      adviceApplies: true
    })
  })

  it('keeps it while the workouts of today are unknown', () => {
    expect(todayAnswer([], about('ride'), { workoutsKnown: false }).adviceApplies).toBe(true)
  })

  it('keeps advice about no session in particular', () => {
    expect(todayAnswer([], advice('rest', 0))).toMatchObject({ lead: 'decision' })
  })
})
