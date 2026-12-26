import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runAdjustStructuredWorkout } from '../../../trigger/adjust-structured-workout'
import { runGenerateStructuredWorkout } from '../../../trigger/generate-structured-workout'
import { resolveWorkoutTargeting } from '../../../trigger/utils/workout-targeting'
import { validateCanonicalForDestination } from '../../../shared/workout-support-matrix'

const mocks = vi.hoisted(() => ({
  generateStructuredAnalysis: vi.fn(),
  templateUpdate: vi.fn(),
  sportSettings: vi.fn()
}))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: mocks.generateStructuredAnalysis,
  buildConciseWorkoutSummary: () => '',
  buildWorkoutSummary: () => ''
}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    workoutTemplate: {
      findUnique: vi.fn(async () => ({
        id: 'template-1',
        userId: 'user-1',
        type: 'Swim',
        title: 'Endurance swim',
        durationSec: 1800,
        structuredWorkout: null,
        user: { ftp: null }
      })),
      update: mocks.templateUpdate
    }
  }
}))

vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: mocks.sportSettings,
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

const powerFirst = {
  primaryMetric: 'power',
  fallbackOrder: ['power', 'pace', 'heartRate', 'rpe'],
  strictPrimary: true
}

const leaf = (type: string, durationSeconds: number, target: Record<string, unknown> = {}) => ({
  type,
  name: type,
  durationSeconds,
  distance: 200,
  ...target
})

const swim = {
  coachInstructions: 'Stay long.',
  steps: [
    leaf('Warmup', 600),
    {
      type: 'Active',
      name: 'Main set',
      reps: 3,
      primaryTarget: 'power',
      power: { value: 0.8, units: '%' },
      steps: [
        leaf('Active', 180, { primaryTarget: 'power', power: { value: 0.9, units: '%' } }),
        leaf('Rest', 60)
      ]
    },
    leaf('Cooldown', 480, { power: 0.5 })
  ]
}

const options = {
  workoutTemplateId: 'template-1',
  generatorOverride: 'legacy_json',
  quotaCheckedAtEnqueue: true
} as const

const flatten = (steps: any[]): any[] =>
  steps.flatMap((step) => [step, ...flatten(step.steps || [])])

describe.each([
  ['generate', () => runGenerateStructuredWorkout(options)],
  ['adjust', () => runAdjustStructuredWorkout({ ...options, adjustments: {} })]
])('%s swim structure targeting (CW-619)', (_name, run) => {
  beforeEach(() => {
    mocks.generateStructuredAnalysis
      .mockReset()
      .mockImplementation(async () => structuredClone(swim))
    mocks.templateUpdate.mockReset().mockImplementation(async ({ data }) => data)
  })

  it.each([
    ['strict', {}],
    ['mixed targets', { strictPrimary: false, allowMixedTargetsPerStep: true }]
  ])('never stores power with a power-first %s policy', async (_case, overrides) => {
    mocks.sportSettings.mockReset().mockResolvedValue({
      ftp: 250,
      thresholdPace: 1.2,
      targetPolicy: { ...powerFirst, ...overrides }
    })

    await expect(run()).resolves.toMatchObject({ success: true })

    const structure = mocks.templateUpdate.mock.calls[0]![0].data.structuredWorkout
    const steps = flatten(structure.steps)
    expect(steps).toHaveLength(5)
    for (const step of steps) {
      expect(step.power).toBeUndefined()
      expect(step.primaryTarget).toBe('pace')
      expect(step.pace).toBeDefined()
    }
    expect(validateCanonicalForDestination(structure, 'Swim', 'intervals')).toEqual([])
  })

  it.each([
    ['strict power-first', {}],
    ['flexible power-first', { strictPrimary: false }],
    ['mixed targets', { strictPrimary: false, allowMixedTargetsPerStep: true }],
    ['pace-first', { primaryMetric: 'pace' }]
  ])('uses no pace without a swim threshold pace (%s)', async (_case, overrides) => {
    mocks.sportSettings
      .mockReset()
      .mockResolvedValue({ lthr: 150, targetPolicy: { ...powerFirst, ...overrides } })
    const paced = structuredClone(swim) as any
    paced.steps[0].pace = { value: 0.9, units: 'Pace' }
    paced.steps[0].primaryTarget = 'pace'
    mocks.generateStructuredAnalysis.mockImplementation(async () => structuredClone(paced))

    await expect(run()).resolves.toMatchObject({ success: true })

    const structure = mocks.templateUpdate.mock.calls[0]![0].data.structuredWorkout
    for (const step of flatten(structure.steps)) {
      expect(step.power).toBeUndefined()
      expect(step.pace).toBeUndefined()
      expect(step.primaryTarget).toBe('heartRate')
    }
  })
})

describe('sport-specific target policy (CW-619)', () => {
  it.each(['Ride', 'Run', undefined])('leaves %s targeting unchanged', (type) => {
    const { targetPolicy } = resolveWorkoutTargeting({ targetPolicy: powerFirst }, null, type)

    expect(targetPolicy.primaryMetric).toBe('power')
    expect(targetPolicy.fallbackOrder).toEqual(powerFirst.fallbackOrder)
  })
})
