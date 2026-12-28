import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  findAdjustedHandSetLoad,
  findEditedSessionLoad,
  findHandSetLoad,
  isHandSetLoad
} from '../../../../server/utils/template-load'
import { sportSettingsRepository } from '../../../../server/utils/repositories/sportSettingsRepository'

vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn() }
}))

const settings = {
  ftp: 250,
  thresholdPace: 1.25,
  powerZones: [
    { min: 0, max: 140 },
    { min: 141, max: 190 },
    { min: 191, max: 225 },
    { min: 226, max: 262 },
    { min: 263, max: 2000 }
  ]
}

// Loads and intensities that the release before CW-1435 stored for these steps.
const FORMER: [string, string, any, number, number][] = [
  [
    'a target across zones',
    'Ride',
    { durationSeconds: 3600, power: { range: { start: 2, end: 3 }, units: 'power_zone' } },
    69,
    0.83
  ],
  [
    'the last power zone',
    'Ride',
    { durationSeconds: 600, reps: 3, power: { value: 5, units: 'power_zone' } },
    162,
    1.8
  ],
  ['a percentage of CSS', 'Swim', { distance: 100, reps: 20, cssPercent: 1.03 }, 33, 0.75],
  ['a written split', 'Swim', { distance: 2000, targetSplit: '1:20/100m' }, 25, 0.75],
  [
    'the send-off of a set',
    'Swim',
    { reps: 10, sendoffSeconds: 240, steps: [{ distance: 100 }, { distance: 50 }] },
    25,
    0.75
  ]
]

describe('loads stored before the formulas changed (CW-1435)', () => {
  beforeEach(() => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(settings as any)
  })

  it.each(FORMER)('recognises the calculated load of %s', async (_, type, step, load, share) => {
    const structure = { steps: [{ type: 'Active', ...step }] }
    expect(await isHandSetLoad(load, share, structure, type, ['athlete'])).toBe(false)
  })

  it.each(FORMER)('keeps a load set by hand next to %s', async (_, type, step, _load, share) => {
    const structure = { steps: [{ type: 'Active', ...step }] }
    expect(await isHandSetLoad(110, share, structure, type, ['athlete'])).toBe(true)
  })
})

it('keeps a load of 0 set by hand when the AI replaces or adjusts the steps', async () => {
  const structuredWorkout = {
    steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 0.7, units: '%' } }]
  }
  const template = { type: 'Ride', tss: 0, structuredWorkout }
  const marked = { ...template, structuredWorkout: { ...structuredWorkout, isLoadHandSet: true } }
  expect(await findHandSetLoad(marked, ['athlete'])).toBe(0)
  expect(await findAdjustedHandSetLoad(marked, structuredWorkout, ['athlete'])).toBe(0)
  expect(await findHandSetLoad(template, ['athlete'])).toBeNull()
})

it.each(['Hike', 'Walk', 'Treadmill walk'])(
  'recognizes the former effort of %s edits',
  async (type) => {
    const structuredWorkout = { steps: [{ type: 'Active', durationSeconds: 3600 }] }
    const next = { steps: [...structuredWorkout.steps, { type: 'Cooldown', durationSeconds: 300 }] }
    const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 }
    for (const tss of [30, 80]) {
      const previous = { type, tss, workIntensity: 0.75, structuredWorkout }
      expect(
        findEditedSessionLoad(
          previous,
          next,
          { workoutType: type, refs, fallbackOrder: ['rpe'] },
          'keep'
        )
      ).toBe(tss)
      expect(await findAdjustedHandSetLoad(previous, next, ['athlete'])).toBe(
        Math.round((tss * 17) / 16)
      )
    }
    expect(await isHandSetLoad(56, null, structuredWorkout, type, ['athlete'])).toBe(false)
    const withWarmup = { steps: [{ type: 'Warmup', durationSeconds: 600 }, ...next.steps] }
    expect(await isHandSetLoad(62, null, withWarmup, type, ['athlete'])).toBe(false)
  }
)

it('keeps a strength load entered one point above its saved rating', async () => {
  const session = {
    type: 'WeightTraining',
    durationSec: 2700,
    tss: 31,
    structuredWorkout: { exercises: [{ name: 'Squat', sets: 2 }], loadRating: { tss: 30 } }
  }
  expect(await findHandSetLoad(session, ['athlete'])).toBe(31)
})
