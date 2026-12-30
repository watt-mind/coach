import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runAdjustStructuredWorkout } from '../../../trigger/adjust-structured-workout'
import { sportSettingsRepository } from '../../../server/utils/repositories/sportSettingsRepository'

const mocks = vi.hoisted(() => ({
  generateStructuredAnalysis: vi.fn(),
  templateUpdate: vi.fn(),
  findTemplate: vi.fn()
}))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: mocks.generateStructuredAnalysis,
  buildConciseWorkoutSummary: () => '',
  buildWorkoutSummary: () => ''
}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    workoutTemplate: { findUnique: mocks.findTemplate, update: mocks.templateUpdate },
    strengthExerciseLibraryItem: { findMany: vi.fn(async () => []) }
  }
}))

vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn(async () => ({ ftp: 300 })),
    getDefault: vi.fn(async () => null)
  }
}))

vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn(async () => []) }
}))

vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

vi.mock('../../../server/utils/structure-generation-run-lifecycle', () => ({
  startStructureGenerationTask: vi.fn(async () => ({ stale: false })),
  finishStructureGenerationTask: vi.fn(),
  failStructureGenerationTaskFromPayload: vi.fn()
}))

const step = (type: string, durationSeconds: number) => ({
  type,
  name: type,
  durationSeconds,
  power: { value: 0.6, units: '%' }
})

/** An endurance ride adding up to 600 + main + 300 seconds. */
const ride = (mainSec: number) => ({
  coachInstructions: 'Stay smooth.',
  steps: [step('Warmup', 600), step('Active', mainSec), step('Cooldown', 300)]
})

const template = (overrides: Record<string, unknown>) =>
  mocks.findTemplate.mockResolvedValue({
    id: 'template-1',
    userId: 'user-1',
    type: 'Ride',
    title: 'Endurance ride',
    durationSec: 3600,
    structuredWorkout: ride(2700),
    user: { ftp: 300 },
    ...overrides
  })

const run = () =>
  runAdjustStructuredWorkout({
    workoutTemplateId: 'template-1',
    adjustments: {},
    generatorOverride: 'legacy_json',
    quotaCheckedAtEnqueue: true
  })

const returns = (structure: unknown) =>
  mocks.generateStructuredAnalysis.mockImplementation(async () => structuredClone(structure))

describe('adjust structured workout duration coverage', () => {
  beforeEach(() => {
    mocks.generateStructuredAnalysis.mockReset()
    mocks.templateUpdate.mockReset().mockImplementation(async ({ data }) => data)
    template({})
  })

  it('accepts 107% of the target for a workout that already has a structure', async () => {
    returns(ride(2952))

    await expect(run()).resolves.toMatchObject({ success: true })
    expect(mocks.generateStructuredAnalysis).toHaveBeenCalledTimes(1)
  })

  it('rejects 122% and tells the retry the measured and allowed durations', async () => {
    returns(ride(3492))

    await expect(run()).rejects.toThrow('duration overshoot too high (122% > 110%)')
    expect(mocks.generateStructuredAnalysis.mock.calls[1]![0]).toContain(
      'planned 3600s, previous draft measured 4392s, accepted 3060s to 3960s'
    )
  })

  it('accepts a swim set on a send-off and counts the rests at the wall', async () => {
    template({ type: 'Swim', title: 'Pace set', durationSec: 1200 })
    const swim = { type: 'Active', name: '100s', reps: 10, distance: 100, sendoffSeconds: 120 }
    returns({ coachInstructions: 'Hold the pace.', steps: [{ ...swim, targetSplit: '1:40/100m' }] })

    await expect(run()).resolves.toMatchObject({ success: true })
    expect(mocks.generateStructuredAnalysis).toHaveBeenCalledTimes(1)
    const { data } = mocks.templateUpdate.mock.calls.at(-1)![0]
    expect(data.durationSec).toBe(1200)
    expect(data.structuredWorkout.steps[0]).toMatchObject({
      primaryTarget: 'pace',
      pace: { rangeMps: { min: 1, max: 1 } }
    })
  })

  it('accepts 75% coverage for resistance training', async () => {
    template({ type: 'Resistance Training', title: 'Core', durationSec: 600 })
    returns({
      coachInstructions: 'Hold steady.',
      blocks: [
        {
          type: 'single_exercise',
          title: 'Core',
          steps: [
            {
              name: 'Plank',
              prescriptionMode: 'duration',
              loadMode: 'none',
              defaultRest: '30s',
              setRows: Array.from({ length: 5 }, () => ({ value: '60' }))
            }
          ]
        }
      ]
    })
    await run()
    expect(mocks.generateStructuredAnalysis).toHaveBeenCalledTimes(1)
    expect(mocks.templateUpdate.mock.calls.at(-1)![0].data.durationSec).toBe(450)
  })

  it('asks no intervals of a gym session titled after a tempo', async () => {
    template({ type: 'WeightTraining', title: 'Tempo Squats', durationSec: 600 })
    returns({
      coachInstructions: 'Lift well.',
      blocks: [
        {
          type: 'single_exercise',
          title: 'Squat',
          steps: [
            {
              name: 'Back Squat',
              defaultRest: '90s',
              setRows: Array.from({ length: 5 }, () => ({ value: '6' }))
            }
          ]
        }
      ]
    })

    await expect(run()).resolves.toMatchObject({ success: true })
  })

  it('measures strength time from the block steps, not the flat exercise list', async () => {
    template({ type: 'WeightTraining', title: 'Strength', durationSec: 1800 })
    returns({
      coachInstructions: 'Lift well.',
      // A flat list that would measure far past the target on its own.
      exercises: [{ name: 'Back Squat', sets: 20, reps: '5', rest: '300s', weight: '60 kg' }],
      blocks: [
        {
          type: 'single_exercise',
          title: 'Squat',
          steps: [
            {
              name: 'Back Squat',
              prescriptionMode: 'reps',
              loadMode: 'weight_kg',
              defaultRest: '150s',
              setRows: Array.from({ length: 8 }, (_, index) => ({
                index: index + 1,
                value: '8',
                loadValue: '60',
                restOverride: '150s'
              }))
            }
          ]
        }
      ]
    })

    await expect(run()).resolves.toMatchObject({ success: true })
  })
})

describe('adjust structured workout asked duration', () => {
  beforeEach(() => {
    mocks.generateStructuredAnalysis.mockReset()
    mocks.templateUpdate.mockReset().mockImplementation(async ({ data }) => data)
    template({})
  })

  const askFor = (durationMinutes: number) =>
    runAdjustStructuredWorkout({
      workoutTemplateId: 'template-1',
      adjustments: { durationMinutes },
      generatorOverride: 'legacy_json',
      quotaCheckedAtEnqueue: true
    })

  it('saves steps that add up to it', async () => {
    const endurance = ride(2400)
    Object.assign(endurance.steps[1]!, { intent: 'endurance' })
    returns(endurance)

    await askFor(60)

    expect(mocks.templateUpdate.mock.calls.at(-1)![0].data.durationSec).toBe(3600)
  })

  it('saves the load of targets for an athlete who trains by zones', async () => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      lthr: 170,
      hrZones: [
        { min: 0, max: 120 },
        { min: 121, max: 145 },
        { min: 146, max: 160 }
      ],
      targetFormatPolicy: { heartRate: { mode: 'zone' } }
    } as any)
    template({ type: 'Run', title: 'Easy run' })
    const zoneRun = (mainSec: number) => {
      const structure = ride(mainSec)
      for (const part of structure.steps as any[]) {
        delete part.power
        part.heartRate = { value: 2, units: 'hr_zone' }
      }
      Object.assign(structure.steps[1]!, { intent: 'endurance' })
      return structure
    }
    const load = async (mainSec: number) => {
      returns(zoneRun(mainSec))
      await askFor(60)
      return mocks.templateUpdate.mock.calls.at(-1)![0].data.tss
    }

    const exact = await load(2700)
    expect(await load(2640)).toBe(exact)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({ ftp: 300 } as any)
  })

  it('accepts a single continuous tempo effort', async () => {
    template({ title: 'Continuous tempo ride' })
    returns(ride(2700))

    await expect(askFor(60)).resolves.toMatchObject({ success: true })
  })
})
