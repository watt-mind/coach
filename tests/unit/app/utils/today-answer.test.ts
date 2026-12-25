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
