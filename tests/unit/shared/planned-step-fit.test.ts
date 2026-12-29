import { describe, expect, it } from 'vitest'
import {
  fitStepsToDuration,
  getStructuredWorkoutStepDurationSec,
  moveMessagesWithSteps,
  scaleStructureToDuration,
  withOneSpelling
} from '../../../shared/planned-step-scaling'
import { prescribesRepeatedWork } from '../../../trigger/utils/structure-generation-prompt'
import { computeStructuredWorkoutMetrics } from '../../../server/utils/structured-workout-persistence'

const step = (type: string, minutes: number, extra: Record<string, unknown> = {}) => ({
  type,
  durationSeconds: minutes * 60,
  ...extra
})
const easy = (minutes: number, extra = {}) =>
  step('Active', minutes, { intent: 'endurance', ...extra })

const fit = (steps: any[], minutes: number, type = 'Run') => {
  const total = getStructuredWorkoutStepDurationSec({ steps })!
  return fitStepsToDuration({ steps }, total, minutes * 60, type)
}
const minutesOf = (structure: any) => structure.steps.map((s: any) => s.durationSeconds / 60)

describe('steps that older imports stored', () => {
  it.each([
    { distance: 100, durationSec: 130 },
    {
      steps: [
        { distance: 50, durationSec: 70 },
        { distance: 50, durationSec: 70 }
      ]
    }
  ])('fits an estimated swim into its two-minute send-off: %o', (swim) => {
    const structure = { steps: [{ ...swim, reps: 4, sendoffSeconds: 120 }] }
    expect(getStructuredWorkoutStepDurationSec(structure)).toBe(480)
  })

  it.each(['durationSec', 'duration_s', 'elapsed_time'])(
    'counts repeated lengths stored in %s',
    (key) => {
      const structure = { steps: [step('Warmup', 10), { reps: 3, steps: [{ [key]: 300 }] }] }
      expect(getStructuredWorkoutStepDurationSec(structure)).toBe(1500)
    }
  )

  it('keeps a prompt at the start of the second step after editing legacy steps', () => {
    const before = { steps: [{ elapsed_time: 600 }, { durationSec: 300 }] }
    const after = { steps: [easy(15), easy(5)], messages: [{ timestamp: 600, text: 'Go' }] }
    expect(moveMessagesWithSteps(before, after).messages[0]?.timestamp).toBe(900)
  })

  it.each(['duration_s', 'elapsed_time'])('stretches a length in %s with the session', (key) => {
    const stored = { steps: [{ type: 'Active', [key]: 1800 }] }

    expect(scaleStructureToDuration(stored, 1800, 3600)!.steps).toEqual([
      { type: 'Active', durationSeconds: 3600 }
    ])
    expect(stored.steps[0]).toEqual({ type: 'Active', [key]: 1800 })
    // Nothing changes without another duration
    expect(scaleStructureToDuration(stored, 1800, 1800)).toBeNull()
  })
})

describe('fitStepsToDuration', () => {
  it('gives the longest easy step what a four-hour run lacks', () => {
    const fitted = fit([step('Warmup', 15), easy(200), step('Cooldown', 15)], 240)

    expect(minutesOf(fitted)).toEqual([15, 210, 15])
  })

  it('shortens it when the steps are too long, with the estimated distance', () => {
    const fitted: any = fit(
      [step('Warmup', 10), easy(60, { distance: 10000, prescribedBy: 'time' })],
      60
    )

    expect(minutesOf(fitted)).toEqual([10, 50])
    expect(fitted.steps[1].distance).toBe(8333)
  })

  it('leaves intervals and takes warm-up and cool-down', () => {
    const set = {
      type: 'Active',
      reps: 4,
      steps: [step('Active', 5, { intent: 'vo2' }), step('Rest', 3)]
    }
    const fitted: any = fit([step('Warmup', 10), set, step('Cooldown', 5)], 56)

    expect(fitted.steps[1]).toBe(set)
    expect([fitted.steps[0].durationSeconds, fitted.steps[2].durationSeconds]).toEqual([840, 600])
  })

  it('does not stretch a recovery between two intervals', () => {
    const work = step('Active', 4, { intent: 'vo2' })
    const jog = step('Active', 3, { intent: 'recovery' })
    const steps = [step('Warmup', 10), work, jog, work, jog, work, step('Cooldown', 10)]

    expect(minutesOf(fit(steps, 42))).toEqual([10, 4, 3, 4, 3, 4, 14])
    // A long easy part between two efforts can still take it.
    const long = [step('Warmup', 10), work, easy(40), work, step('Cooldown', 10)]
    expect(minutesOf(fit(long, 72))).toEqual([10, 4, 44, 4, 10])
  })

  it('names the new length where the text of the step names the old one', () => {
    const texts = {
      name: '50 min easy',
      description: 'Hold it for 50 minutes, drink every 15 min.'
    }
    const fitted: any = fit([step('Warmup', 10), easy(50, texts)], 65)

    expect(fitted.steps[1]).toMatchObject({
      name: '55 min easy',
      description: 'Hold it for 55 minutes, drink every 15 min.'
    })
  })

  it('keeps the steps when nothing can take the difference', () => {
    expect(fit([step('Active', 40, { intent: 'tempo' })], 45)).toBeNull()
    expect(fit([step('Warmup', 5), step('Active', 40, { intent: 'tempo' })], 60)).toBeNull()
  })

  it('keeps sessions whose length comes from distances', () => {
    expect(fit([step('Warmup', 10), { type: 'Active', distance: 5000 }, easy(20)], 90)).toBeNull()
    expect(fit([easy(20)], 30, 'Swim')).toBeNull()
  })
})

describe('other spellings of step lengths', () => {
  it('scales a step that only has durationSec', () => {
    const scaled: any = scaleStructureToDuration(
      { steps: [{ type: 'Active', durationSec: 1800 }] },
      1800,
      3600
    )

    expect(scaled.steps).toEqual([{ type: 'Active', durationSeconds: 3600 }])
  })

  it('reads distanceMeters as the distance', () => {
    expect(withOneSpelling({ steps: [{ distanceMeters: 5000 }] })).toEqual({
      steps: [{ distance: 5000 }]
    })
  })
})

describe('prescribesRepeatedWork', () => {
  it.each(['Continuous tempo run', 'Tempo run', 'Steady threshold ride', 'Sweet spot'])(
    'allows one effort for %s',
    (title) => {
      expect(prescribesRepeatedWork({ title })).toBe(false)
    }
  )

  it.each(['Threshold ride', 'Tempo intervals', '3x10 tempo', '4 x 8 min', 'VO2 max'])(
    'asks for work blocks for %s',
    (title) => {
      expect(prescribesRepeatedWork({ title })).toBe(true)
    }
  )
})

describe('load of a distance session without a known pace', () => {
  it('is rated over the planned time, not the guessed one', () => {
    const metrics = (sessionDurationSec?: number) =>
      computeStructuredWorkoutMetrics(
        { steps: [{ type: 'Active', distance: 10000, heartRate: { value: 0.8, units: 'LTHR' } }] },
        {
          refs: { ftp: 0, lthr: 170, maxHr: 190, thresholdPace: 0 },
          fallbackOrder: ['heartRate'],
          workoutType: 'Run',
          sessionDurationSec
        }
      )

    expect(metrics().tss).toBe(64)
    expect(metrics(5400)).toMatchObject({ tss: 96, workIntensity: 0.8 })
  })
})
