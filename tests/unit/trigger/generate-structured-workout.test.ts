import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computeStructuredWorkoutHash } from '../../../server/utils/planned-workout-structure-sync'
import { hasValidRepeatBlockRecovery } from '../../../server/utils/structured-workout-validation'
import {
  buildDraftOutputRules,
  buildLegacyStructureInstructions,
  buildSportSpecificInstructions
} from '../../../trigger/utils/structure-generation-prompt'
import { normalizeTargetFormatPolicy } from '../../../server/utils/workout-target-format-policy'
import { WorkoutConverter } from '../../../server/utils/workout-converter'
import { writeCanonicalPlannedWorkoutStructure } from '../../../server/utils/canonical-planned-workout-write'
import { computeStructuredWorkoutMetrics } from '../../../server/utils/structured-workout-persistence'
import { prisma } from '../../../server/utils/db'
import { runGenerateStructuredWorkout } from '../../../trigger/generate-structured-workout'
import { runGenerateAdHocWorkout } from '../../../trigger/generate-ad-hoc-workout'

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  generateStructuredAnalysis: vi.fn(),
  findUsage: vi.fn(),
  releaseUsage: vi.fn(),
  countReleased: vi.fn(async () => 0),
  templateUpdate: vi.fn(),
  sportSettings: vi.fn(),
  findPlanned: vi.fn(),
  updatePlanned: vi.fn(),
  sync: vi.fn(),
  removeEvents: vi.fn()
}))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: mocks.generateStructuredAnalysis,
  buildConciseWorkoutSummary: () => '',
  buildWorkoutSummary: () => ''
}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    llmUsage: {
      findFirst: mocks.findUsage,
      updateMany: mocks.releaseUsage,
      count: mocks.countReleased
    },
    calendarNote: { findMany: async () => [] },
    workoutStructureGenerationRun: { findFirst: vi.fn(async () => null) },
    strengthExerciseLibraryItem: { findMany: async () => [] },
    workoutSet: { findMany: async () => [] },
    workoutTemplate: {
      findUnique: vi.fn(async () => ({
        id: 'template-1',
        userId: 'user-1',
        type: 'Ride',
        title: 'Endurance ride',
        durationSec: 1800,
        structuredWorkout: null,
        user: { ftp: null }
      })),
      update: mocks.templateUpdate
    },
    user: { findUnique: mocks.findUser },
    report: { findFirst: vi.fn(async () => null) },
    goal: { findMany: vi.fn(async () => []) },
    integration: { findFirst: vi.fn(async () => ({ settings: {} })) },
    trainingAvailability: { findFirst: vi.fn(async () => null) },
    plannedWorkout: {
      create: vi.fn(async ({ data }) => ({ id: 'planned-1', ...data })),
      findUnique: mocks.findPlanned,
      updateMany: mocks.updatePlanned
    }
  }
}))

vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getByDate: vi.fn(async () => null) }
}))

vi.mock('../../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: vi.fn(async () => ({ status: 'queued', runId: 'r1' }))
}))

vi.mock('../../../server/utils/intervals-sync', () => ({
  autoUploadPlannedWorkoutToIntervalsIfEnabled: vi.fn(),
  removeReplacedPlannedWorkoutsFromIntervals: mocks.removeEvents,
  syncPlannedWorkoutToIntervals: mocks.sync
}))

vi.mock('../../../server/utils/canonical-planned-workout-write', () => ({
  writeCanonicalPlannedWorkoutStructure: vi.fn(async () => ({ stale: false }))
}))

vi.mock('../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))

vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: mocks.sportSettings }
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

describe('Structured Workout Generator - Repeat Block Recovery Validation', () => {
  describe('hasValidRepeatBlockRecovery', () => {
    it('accepts valid repeat blocks with non-zero recovery rest steps', () => {
      const steps = [
        { type: 'Warmup', name: 'Warm Up', durationSeconds: 600 },
        {
          reps: 4,
          name: 'Threshold Set',
          steps: [
            { type: 'Active', name: '8min Threshold', durationSeconds: 480 },
            { type: 'Rest', name: '2min Rest', durationSeconds: 120 }
          ]
        },
        { type: 'Cooldown', name: 'Cool Down', durationSeconds: 300 }
      ]

      const result = hasValidRepeatBlockRecovery(steps)
      expect(result.valid).toBe(true)
      expect(result.reason).toBeNull()
    })

    it('rejects repeat blocks containing only Active work steps without recovery', () => {
      const steps = [
        { type: 'Warmup', name: 'Warm Up', durationSeconds: 600 },
        {
          reps: 4,
          name: '4x8min Threshold Continuous Work',
          steps: [{ type: 'Active', name: '8min Threshold', durationSeconds: 480 }]
        },
        { type: 'Cooldown', name: 'Cool Down', durationSeconds: 300 }
      ]

      const result = hasValidRepeatBlockRecovery(steps)
      expect(result.valid).toBe(false)
      expect(result.reason).toContain('lacks recovery/rest steps')
      expect(result.reason).toContain('4x8min Threshold Continuous Work')
    })

    it('rejects repeat blocks where rest step duration is zero', () => {
      const steps = [
        {
          reps: 4,
          name: 'Zero Rest Set',
          steps: [
            { type: 'Active', name: '8min Threshold', durationSeconds: 480 },
            { type: 'Rest', name: '0min Rest', durationSeconds: 0 }
          ]
        }
      ]

      const result = hasValidRepeatBlockRecovery(steps)
      expect(result.valid).toBe(false)
      expect(result.reason).toContain('lacks recovery/rest steps')
    })

    it('accepts repeat blocks with explicit restSeconds > 0', () => {
      const steps = [
        {
          reps: 5,
          name: 'Swim Set',
          steps: [{ type: 'Active', name: '100m Free', distanceMeters: 100, restSeconds: 30 }]
        }
      ]

      const result = hasValidRepeatBlockRecovery(steps)
      expect(result.valid).toBe(true)
      expect(result.reason).toBeNull()
    })

    it('accepts repeat blocks with intent="recovery" or intent="rest"', () => {
      const steps = [
        {
          reps: 3,
          name: 'VO2 Max Set',
          steps: [
            { type: 'Active', intent: 'vo2', name: '3min VO2', durationSeconds: 180 },
            { type: 'Active', intent: 'recovery', name: '3min Easy Spin', durationSeconds: 180 }
          ]
        }
      ]

      const result = hasValidRepeatBlockRecovery(steps)
      expect(result.valid).toBe(true)
      expect(result.reason).toBeNull()
    })

    it('rejects nested repeat blocks lacking recovery', () => {
      const steps = [
        {
          type: 'Active',
          name: 'Main Block',
          steps: [
            {
              reps: 3,
              name: 'Nested Hard Efforts',
              steps: [{ type: 'Active', name: '3min Hard', durationSeconds: 180 }]
            }
          ]
        }
      ]

      const result = hasValidRepeatBlockRecovery(steps)
      expect(result.valid).toBe(false)
      expect(result.reason).toContain('Nested Hard Efforts')
    })

    it('passes structures without any repeat blocks', () => {
      const steps = [
        { type: 'Warmup', name: 'Warm Up', durationSeconds: 600 },
        { type: 'Active', name: 'Steady Z2', durationSeconds: 2400 },
        { type: 'Cooldown', name: 'Cool Down', durationSeconds: 600 }
      ]

      const result = hasValidRepeatBlockRecovery(steps)
      expect(result.valid).toBe(true)
      expect(result.reason).toBeNull()
    })
  })

  // CW-583: repeat sets emitted flattened (no repeat wrapper) have no step with
  // reps > 1, so the original check never inspected them and an athlete received
  // e.g. 3x8min threshold as one continuous 24min block.
  describe('hasValidRepeatBlockRecovery - flattened repeat sets', () => {
    const warmup = { type: 'Warmup', name: 'Warm Up', durationSeconds: 600 }
    const cooldown = { type: 'Cooldown', name: 'Cool Down', durationSeconds: 300 }
    const threshold = (name = '8min Threshold') => ({
      type: 'Active',
      name,
      durationSeconds: 480,
      power: { value: 0.95 }
    })

    it('rejects 3x8min emitted as three identical Active steps with no recovery', () => {
      const result = hasValidRepeatBlockRecovery([
        warmup,
        threshold(),
        threshold(),
        threshold(),
        cooldown
      ])

      expect(result.valid).toBe(false)
      expect(result.reason).toContain('no recovery between them')
      expect(result.reason).toContain('3 consecutive')
    })

    it('rejects a flattened 2x20 pair', () => {
      const twenty = { type: 'Active', name: '20min SST', durationSeconds: 1200 }

      const result = hasValidRepeatBlockRecovery([warmup, twenty, twenty, cooldown])

      expect(result.valid).toBe(false)
      expect(result.reason).toContain('2 consecutive')
    })

    it('accepts the same reps when recovery separates them', () => {
      const recovery = { type: 'Rest', name: '2min Easy', durationSeconds: 120 }

      const result = hasValidRepeatBlockRecovery([
        warmup,
        threshold(),
        recovery,
        threshold(),
        recovery,
        threshold(),
        cooldown
      ])

      expect(result.valid).toBe(true)
      expect(result.reason).toBeNull()
    })

    it('accepts a single steady-state effort', () => {
      const result = hasValidRepeatBlockRecovery([
        warmup,
        { type: 'Active', name: 'Steady Z2', durationSeconds: 2400 },
        cooldown
      ])

      expect(result.valid).toBe(true)
      expect(result.reason).toBeNull()
    })

    it('accepts over-unders, which are legitimately continuous', () => {
      const over = { type: 'Active', name: 'Over', durationSeconds: 120, power: { value: 1.05 } }
      const under = { type: 'Active', name: 'Under', durationSeconds: 120, power: { value: 0.95 } }

      const result = hasValidRepeatBlockRecovery([warmup, over, under, over, under, cooldown])

      expect(result.valid).toBe(true)
      expect(result.reason).toBeNull()
    })

    it('accepts a progressive ramp of differing efforts', () => {
      const result = hasValidRepeatBlockRecovery([
        warmup,
        { type: 'Active', name: 'Step 1', durationSeconds: 300, power: { value: 0.8 } },
        { type: 'Active', name: 'Step 2', durationSeconds: 300, power: { value: 0.9 } },
        { type: 'Active', name: 'Step 3', durationSeconds: 300, power: { value: 1.0 } },
        cooldown
      ])

      expect(result.valid).toBe(true)
      expect(result.reason).toBeNull()
    })

    it('accepts identical efforts separated by an intent-based recovery step', () => {
      const spin = {
        type: 'Active',
        intent: 'recovery',
        name: 'Easy Spin',
        durationSeconds: 180
      }

      const result = hasValidRepeatBlockRecovery([threshold(), spin, threshold()])

      expect(result.valid).toBe(true)
      expect(result.reason).toBeNull()
    })

    it('detects a flattened set nested inside a container step', () => {
      const result = hasValidRepeatBlockRecovery([
        {
          type: 'Active',
          name: 'Main Block',
          steps: [threshold(), threshold(), threshold()]
        }
      ])

      expect(result.valid).toBe(false)
      expect(result.reason).toContain('no recovery between them')
    })
  })

  describe('Prompt instructions for repeat block recovery', () => {
    it('buildDraftOutputRules includes mandatory recovery rules for repeat blocks', () => {
      const rules = buildDraftOutputRules({ preserveExistingStructure: false })
      expect(rules).toContain('reps > 1')
      expect(rules).toContain('non-zero recovery/rest steps')
    })

    it('buildLegacyStructureInstructions includes mandatory recovery rules for repeat blocks', () => {
      const instructions = buildLegacyStructureInstructions({
        workoutType: 'Ride',
        durationMinutes: 60,
        mode: 'generate',
        persona: 'Supportive'
      })
      expect(instructions).toContain('reps > 1')
      expect(instructions).toContain('non-zero recovery/rest steps')
    })

    it('buildSportSpecificInstructions includes recovery instructions for cycling and running', () => {
      const targetFormatPolicy = normalizeTargetFormatPolicy(null)
      const cyclingRules = buildSportSpecificInstructions({
        workoutType: 'Ride',
        targetFormatPolicy,
        steadyTargetStyleRule: 'Prefer metric ranges'
      })
      const runningRules = buildSportSpecificInstructions({
        workoutType: 'Run',
        targetFormatPolicy,
        steadyTargetStyleRule: 'Prefer metric ranges'
      })

      expect(cyclingRules).toContain(
        'Repeat blocks (reps > 1) MUST contain non-zero recovery/rest steps'
      )
      expect(runningRules).toContain(
        'Repeat blocks (reps > 1) MUST contain non-zero recovery/rest steps'
      )
    })
  })
})

const powerZones = [{ name: 'Z2 Endurance', min: 140, max: 190 }]
const singleValue = { power: { mode: 'percentFtp', preferRange: false } }

const ride = (...main: Record<string, unknown>[]) => ({
  coachInstructions: 'Stay smooth.',
  steps: [
    { type: 'Warmup', name: 'Warm up', durationSeconds: 600, power: { value: 0.5, units: '%' } },
    ...main,
    { type: 'Cooldown', name: 'Cool down', durationSeconds: 300, power: { value: 0.4, units: '%' } }
  ]
})

const active = (target: Record<string, unknown>) => ({
  type: 'Active',
  name: 'Main',
  durationSeconds: 900,
  ...target
})

const run = () =>
  runGenerateStructuredWorkout({
    workoutTemplateId: 'template-1',
    generatorOverride: 'legacy_json',
    quotaCheckedAtEnqueue: true
  })

const prompts = () => mocks.generateStructuredAnalysis.mock.calls.map((call) => call[0] as string)
const saved = () => mocks.templateUpdate.mock.calls[0]![0].data
const savedMain = () => saved().structuredWorkout.steps[1]

describe('generate structured workout allowance on a retried run', () => {
  const requestedAt = '2026-02-15T06:00:00.000Z'
  const attempt = async (attemptNumber: number) => {
    mocks.sportSettings.mockResolvedValue({ ftp: null, powerZones })
    mocks.templateUpdate.mockImplementation(async ({ data }) => data)
    mocks.generateStructuredAnalysis
      .mockReset()
      .mockImplementation(async () => ride(active({ power: { value: 0.7, units: '%' } })))
    await runGenerateStructuredWorkout(
      {
        workoutTemplateId: 'template-1',
        generatorOverride: 'legacy_json',
        quotaCheckedAtEnqueue: true,
        requestedAt
      },
      { attemptNumber }
    )
    return mocks.generateStructuredAnalysis.mock.calls[0]![3].counted
  }

  it('counts only one successful call over all attempts', async () => {
    mocks.findUsage.mockResolvedValue({ id: 'usage-1' })
    expect(await attempt(1)).toBe(true)
    expect(await attempt(2)).toBe(false)
    expect(mocks.findUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: expect.objectContaining({
          entityId: 'template-1',
          operation: 'generate_structured_workout',
          counted: true,
          createdAt: { gte: new Date(requestedAt) }
        })
      })
    )
  })

  it('counts a retry when no earlier call succeeded', async () => {
    mocks.findUsage.mockResolvedValue(null)
    expect(await attempt(2)).toBe(true)
  })
})

describe('generated workouts that fail validation', () => {
  beforeEach(() => {
    mocks.generateStructuredAnalysis.mockReset()
    mocks.releaseUsage.mockReset()
    mocks.templateUpdate.mockReset().mockImplementation(async ({ data }) => data)
    mocks.sportSettings.mockReset().mockResolvedValue({ ftp: null, powerZones })
  })

  const returns = (structure: unknown) =>
    mocks.generateStructuredAnalysis.mockImplementation(
      async (_prompt, _schema, _model, tracking) => {
        await tracking.onUsageLogged(tracking.counted ? 'counted' : 'retry')
        return structuredClone(structure)
      }
    )

  it('adds the missing recovery when the retry still lacks it', async () => {
    returns(ride({ reps: 3, name: 'Set', steps: [active({ durationSeconds: 300 })] }))

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(prompts()).toHaveLength(2)
    expect(prompts()[1]).toContain('lacks recovery')
    expect(savedMain().steps).toHaveLength(2)
    expect(savedMain().steps[1]).toMatchObject({ type: 'Rest' })
    expect(mocks.releaseUsage).not.toHaveBeenCalled()
  })

  it('gives back only what the failed run itself took', async () => {
    returns(ride(active({ durationSeconds: 60 })))

    await expect(run()).rejects.toThrow('duration coverage too low')

    expect(mocks.releaseUsage).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'counted', counted: true },
      data: { counted: false, errorType: 'run_failed' }
    })
  })

  it('stops giving it back after ten failed runs in a day', async () => {
    mocks.countReleased.mockResolvedValueOnce(10)
    returns(ride(active({ durationSeconds: 60 })))

    await expect(run()).rejects.toThrow('duration coverage too low')

    expect(mocks.releaseUsage).not.toHaveBeenCalled()
  })
})

describe('publishing a generated structure to Intervals.icu', () => {
  const planned = {
    id: 'planned-1',
    userId: 'user-1',
    externalId: 'ai-gen-1',
    syncStatus: 'LOCAL_ONLY',
    type: 'Ride',
    title: 'Endurance ride',
    date: new Date('2026-03-16T00:00:00Z'),
    durationSec: 1800,
    structuredWorkout: null,
    user: { ftp: null }
  }

  it('fills the asked duration, counting the recovery after the last interval', async () => {
    mocks.sportSettings.mockResolvedValue({ ftp: null, powerZones })
    mocks.generateStructuredAnalysis.mockReset().mockImplementation(async () => {
      const power = { value: 0.5, units: '%' }
      return {
        coachInstructions: 'Stay smooth.',
        steps: [
          { type: 'Warmup', name: 'Warm up', durationSeconds: 600, power },
          {
            type: 'Active',
            name: 'Set',
            reps: 5,
            steps: [
              { type: 'Active', name: 'On', durationSeconds: 180, power: { value: 1, units: '%' } },
              { type: 'Rest', name: 'Off', durationSeconds: 180, power }
            ]
          },
          { type: 'Cooldown', name: 'Cool down', durationSeconds: 600, power }
        ]
      }
    })
    mocks.findPlanned.mockResolvedValue({ ...planned, durationSec: 47 * 60 })
    vi.mocked(writeCanonicalPlannedWorkoutStructure)
      .mockClear()
      .mockResolvedValueOnce({ stale: true } as any)

    await runGenerateStructuredWorkout({
      plannedWorkoutId: 'planned-1',
      generatorOverride: 'legacy_json',
      quotaCheckedAtEnqueue: true
    })

    const written = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.calls[0]![0]
    // The steps came to 50 minutes of the 47 asked for, so the cool-down is shorter. Without a
    // preserved duration, the write takes the length of the steps.
    expect(written.preservePlannedDuration).toBeNull()
    expect((written.structure as any).steps.map((step: any) => step.durationSeconds)).toEqual([
      600,
      undefined,
      420
    ])
    expect(
      computeStructuredWorkoutMetrics(written.structure, {
        refs: written.refs!,
        fallbackOrder: written.fallbackOrder!,
        workoutType: 'Ride'
      }).durationSec
    ).toBe(47 * 60)
  })

  it('gives back the unit of a run that an edit superseded meanwhile', async () => {
    mocks.releaseUsage.mockReset()
    mocks.sync.mockReset()
    mocks.sportSettings.mockResolvedValue({ ftp: null, powerZones })
    mocks.generateStructuredAnalysis
      .mockReset()
      .mockImplementation(async (_prompt, _schema, _model, tracking) => {
        await tracking.onUsageLogged('usage-1')
        return ride(active({ power: { value: 0.7, units: '%' } }))
      })
    mocks.findPlanned.mockResolvedValue(planned)
    vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValueOnce({ stale: true } as any)

    const result = await runGenerateStructuredWorkout({
      plannedWorkoutId: 'planned-1',
      generatorOverride: 'legacy_json',
      quotaCheckedAtEnqueue: true
    })

    expect(result).toMatchObject({ success: false, stale: true })
    expect(mocks.releaseUsage).toHaveBeenCalledOnce()
    expect(mocks.sync).not.toHaveBeenCalled()
  })

  it('writes no steps for a session that became a rest day', async () => {
    mocks.generateStructuredAnalysis.mockReset()
    mocks.findPlanned.mockResolvedValue({ ...planned, type: 'Rest', durationSec: 0 })

    const result = await runGenerateStructuredWorkout({
      plannedWorkoutId: 'planned-1',
      quotaCheckedAtEnqueue: true
    })

    expect(result).toMatchObject({ success: false, skipped: true })
    expect(mocks.generateStructuredAnalysis).not.toHaveBeenCalled()
  })

  it.each([
    ['the version the athlete saw', { steps: [{ duration: 600 }] }, true],
    ['a newer version', { steps: [{ duration: 900 }] }, false]
  ])('ends a conflict by a regeneration chosen for it with %s', async (_name, pending, ends) => {
    mocks.sportSettings.mockResolvedValue({ ftp: null, powerZones })
    mocks.generateStructuredAnalysis
      .mockReset()
      .mockImplementation(async () => ride(active({ power: { value: 0.7, units: '%' } })))
    mocks.findPlanned.mockResolvedValue({
      ...planned,
      syncConflict: true,
      pendingRemoteStructuredWorkout: pending
    })
    vi.mocked(writeCanonicalPlannedWorkoutStructure)
      .mockClear()
      .mockResolvedValueOnce({ stale: true } as any)

    await runGenerateStructuredWorkout({
      plannedWorkoutId: 'planned-1',
      generatorOverride: 'legacy_json',
      resolvedConflictHash: computeStructuredWorkoutHash({ steps: [{ duration: 600 }] })!
    })
    const { extra } = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.calls[0]![0]
    expect(extra!.syncConflict).toBe(ends ? false : undefined)
  })

  it.each([
    ['takes the event back when the workout was deleted meanwhile', true],
    ['keeps the event when the workout only changed meanwhile', false]
  ])('%s', async (_name, isDeleted) => {
    mocks.sportSettings.mockResolvedValue({ ftp: null, powerZones })
    mocks.generateStructuredAnalysis
      .mockReset()
      .mockImplementation(async () => ride(active({ power: { value: 0.7, units: '%' } })))
    mocks.removeEvents.mockReset()
    mocks.findPlanned.mockResolvedValue(planned)
    mocks.updatePlanned.mockResolvedValue({ count: 0 })
    mocks.sync.mockImplementation(async () => {
      if (isDeleted) mocks.findPlanned.mockResolvedValue(null)
      return { success: true, synced: true, result: { id: 777 } }
    })

    await runGenerateStructuredWorkout({
      plannedWorkoutId: 'planned-1',
      generatorOverride: 'legacy_json',
      quotaCheckedAtEnqueue: true
    })

    expect(mocks.sync).toHaveBeenCalled()
    expect(mocks.removeEvents.mock.calls).toEqual(
      isDeleted ? [['user-1', [{ id: 'planned-1', externalId: '777' }]]] : []
    )
    const saveId = {
      where: { id: 'planned-1', externalId: 'ai-gen-1' },
      data: { externalId: '777' }
    }
    if (isDeleted) expect(mocks.updatePlanned).not.toHaveBeenCalledWith(saveId)
    else expect(mocks.updatePlanned).toHaveBeenCalledWith(saveId)
  })

  it.each([
    ['succeeded', { success: true, synced: true, result: { id: 777 } }, { externalId: '777' }],
    ['failed', { synced: false, error: 'down' }, { syncStatus: 'PENDING' }]
  ])(
    'records a publish that %s on the revision of the structure write, not of the run (CW-1272)',
    async (_name, syncResult, data) => {
      mocks.sportSettings.mockResolvedValue({ ftp: null, powerZones })
      mocks.generateStructuredAnalysis
        .mockReset()
        .mockImplementation(async () => ride(active({ power: { value: 0.7, units: '%' } })))
      // Earlier failed runs raised generationRevision past structureRevision.
      mocks.findPlanned.mockResolvedValue({ ...planned, structureRevision: 1 })
      mocks.updatePlanned.mockReset().mockResolvedValue({ count: 1 })
      mocks.sync.mockReset().mockResolvedValue(syncResult)

      await runGenerateStructuredWorkout({
        plannedWorkoutId: 'planned-1',
        generationRevision: 3,
        generatorOverride: 'legacy_json',
        quotaCheckedAtEnqueue: true
      })

      expect(mocks.updatePlanned).toHaveBeenCalledWith({
        where: {
          id: 'planned-1',
          structureRevision: 1,
          ...(syncResult.synced && { syncConflict: false })
        },
        data: expect.objectContaining(data)
      })
    }
  )
})

describe('generate structured workout FTP handling', () => {
  beforeEach(() => {
    mocks.generateStructuredAnalysis.mockReset()
    mocks.templateUpdate.mockReset().mockImplementation(async ({ data }) => data)
    mocks.sportSettings
      .mockReset()
      .mockResolvedValue({ ftp: null, powerZones, targetFormatPolicy: singleValue })
  })

  const returns = (structure: unknown) =>
    mocks.generateStructuredAnalysis.mockImplementation(async () => structuredClone(structure))

  it('accepts 75% coverage for a strength session', async () => {
    const template = {
      id: 'template-1',
      userId: 'user-1',
      type: 'Strength',
      title: 'Core',
      durationSec: 600,
      structuredWorkout: null,
      user: { ftp: null }
    }
    vi.mocked(prisma.workoutTemplate.findUnique)
      .mockResolvedValueOnce(template as any)
      .mockResolvedValueOnce(template as any)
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

  it.each([
    ['Plank', 'duration', '60', 5, 450, 5],
    ['Sled push', 'distance_meters', '100', 4, 627, 7]
  ] as const)(
    'saves the validated totals for %s',
    async (name, prescriptionMode, value, sets, durationSec, tss) => {
      const template = {
        id: 'template-1',
        userId: 'user-1',
        type: 'WeightTraining',
        title: name,
        durationSec,
        structuredWorkout: null,
        user: { ftp: null }
      }
      vi.mocked(prisma.workoutTemplate.findUnique)
        .mockResolvedValueOnce(template as any)
        .mockResolvedValueOnce(template as any)
      returns({
        blocks: [
          {
            type: 'single_exercise',
            title: 'Work',
            steps: [
              {
                name,
                prescriptionMode,
                loadMode: 'none',
                defaultRest: sets === 5 ? '30s' : '',
                setRows: Array.from({ length: sets }, () => ({ value }))
              }
            ]
          }
        ]
      })
      await run()
      expect(saved()).toMatchObject({ durationSec, tss })
    }
  )
  it('keeps a load that was set by hand on a library template', async () => {
    const template = {
      id: 'template-1',
      userId: 'user-1',
      type: 'Ride',
      title: 'Endurance ride',
      durationSec: 1800,
      tss: 80,
      structuredWorkout: { steps: [], isLoadHandSet: true },
      user: { ftp: null }
    }
    vi.mocked(prisma.workoutTemplate.findUnique)
      .mockResolvedValueOnce(template as any)
      .mockResolvedValueOnce(template as any)
    returns(ride(active({ power: { value: 0.7, units: '%' } })))

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(saved().tss).toBe(80)
    expect(saved().structuredWorkout.isLoadHandSet).toBe(true)
    expect(saved().workIntensity).toBeCloseTo(0.6, 1)
  })

  it.each([
    ['steps', { structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 900 }] } }],
    ['duration', { durationSec: 5400 }]
  ])('keeps the %s edited on a template while the AI worked', async (_name, edit) => {
    const template = {
      id: 'template-1',
      userId: 'user-1',
      type: 'Ride',
      title: 'Endurance ride',
      durationSec: 1800,
      structuredWorkout: null,
      user: { ftp: null }
    }
    vi.mocked(prisma.workoutTemplate.findUnique)
      .mockResolvedValueOnce(template as any)
      .mockResolvedValueOnce({ ...template, ...edit } as any)
    returns(ride(active({ power: { value: 0.7, units: '%' } })))

    await expect(run()).resolves.toMatchObject({ success: false, stale: true })
    expect(mocks.templateUpdate).not.toHaveBeenCalled()
  })

  it('keeps an edit saved between the check and the write', async () => {
    mocks.templateUpdate.mockRejectedValue(Object.assign(new Error('gone'), { code: 'P2025' }))
    returns(ride(active({ power: { value: 0.7, units: '%' } })))

    await expect(run()).resolves.toMatchObject({ success: false, stale: true })
  })

  it('keeps strict RPE targeting in a cycling prompt without an FTP', async () => {
    mocks.sportSettings.mockResolvedValue({
      ftp: null,
      targetPolicy: { primaryMetric: 'rpe', strictPrimary: true }
    })
    returns(ride(active({ rpe: 6 })))
    await run()
    expect(prompts()[0]).not.toMatch(/% FTP|power targets only as percent/i)
  })

  it('asks for percent or RPE targets and names no watts without an FTP', async () => {
    returns(ride(active({ power: { value: 0.7, units: '%' } })))

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(prompts()).toHaveLength(1)
    expect(prompts()[0]).toContain('FTP is unknown')
    expect(prompts()[0]).toContain('percent of threshold')
    expect(prompts()[0]).toContain('RPE')
    expect(prompts()[0]).not.toMatch(/\d\s*W\b/)
    expect(savedMain().power).toMatchObject({ value: 0.7, units: '%' })
    // 600s at 0.5, 900s at 0.7, 300s at 0.4
    expect(saved().tss).toBe(18)
  })

  it.each([
    ['value', { power: { value: 200, units: 'w' } }],
    ['range', { power: { range: { start: 190, end: 210 }, units: 'watts' } }],
    ['unitless', { power: { value: 200 } }],
    ['bare number', { power: 200 }],
    ['top-level', { value: 200 }]
  ])('retries, then drops a %s watt target without an FTP', async (_name, target) => {
    returns(ride(active({ ...target, rpe: 6 })))

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(prompts()).toHaveLength(2)
    expect(prompts()[1]).toContain('FTP is unknown')
    // The corrective retry belongs to the same run, which takes one unit of the allowance.
    const counted = mocks.generateStructuredAnalysis.mock.calls.map((call) => call[3].counted)
    expect(counted).toEqual([true, false])
    // The export needs a power value, so the effort is stored as a share of FTP.
    expect(savedMain().power).toMatchObject({ value: 0.6, units: '%' })
    expect(savedMain()).toMatchObject({ rpe: 6, primaryTarget: 'rpe' })
    expect(JSON.stringify(saved().structuredWorkout.steps)).not.toMatch(/"w(atts)?"/)
    // 600s at 0.5, 900s at RPE 6, 300s at 0.4
    expect(saved().tss).toBe(15)
  })

  it('exports an RPE-only step at its effort level, not at 0 W, without an FTP', async () => {
    returns(ride(active({ rpe: 6 })))
    await run()

    const zwo = WorkoutConverter.toZWO({
      title: 'Ride',
      description: '',
      type: 'Ride',
      steps: saved().structuredWorkout.steps
    } as any)
    expect(zwo).toContain('Power="0.6')
    expect(zwo).not.toMatch(/Power(Low|High)?="0(\.0+)?"/)
  })

  it('keeps heart rate as the main target of a step that also has an RPE', async () => {
    returns(
      ride(active({ rpe: 6, primaryTarget: 'heartRate', heartRate: { value: 0.8, units: 'LTHR' } }))
    )
    await run()

    expect(savedMain().primaryTarget).toBe('heartRate')
  })

  it('reads "percent" units as relative without an FTP', async () => {
    returns(ride(active({ power: { value: 80, units: 'percent' } })))
    await run()

    expect(prompts()).toHaveLength(1)
    expect(savedMain().power).toMatchObject({ value: 0.8, units: '%' })
  })

  it('never converts percent targets through watts, whatever the sport settings ask for', async () => {
    mocks.sportSettings.mockResolvedValue({
      ftp: null,
      powerZones,
      targetFormatPolicy: { power: { mode: 'watts', preferRange: false } }
    })
    returns(ride(active({ power: { value: 80, units: '%' } })))

    await run()

    expect(savedMain().power).toMatchObject({ value: 0.8, units: '%' })
  })

  it('keeps watt conversion and the FTP in the prompt when an FTP is configured', async () => {
    mocks.sportSettings.mockResolvedValue({
      ftp: 300,
      powerZones,
      targetFormatPolicy: singleValue
    })
    returns(ride(active({ power: { value: 240, units: 'w' } })))

    await run()

    expect(prompts()).toHaveLength(1)
    expect(prompts()[0]).toContain('FTP: 300W')
    expect(prompts()[0]).toContain('140-190 W')
    expect(prompts()[0]).not.toContain('FTP is unknown')
    expect(savedMain().power).toMatchObject({ value: 0.8, units: '%' })
  })
})

describe('generate structured workout corrective retry', () => {
  beforeEach(() => {
    mocks.generateStructuredAnalysis.mockReset()
    mocks.templateUpdate.mockReset().mockImplementation(async ({ data }) => data)
    mocks.sportSettings.mockReset().mockResolvedValue({ ftp: 300, powerZones })
  })

  const main = (durationSeconds: number) =>
    active({ durationSeconds, power: { value: 0.7, units: '%' } })

  it.each([
    ['short', 100, 1000],
    ['long', 1500, 2400]
  ])('states the measured and accepted durations for a too %s draft', async (_n, sec, total) => {
    mocks.generateStructuredAnalysis
      .mockResolvedValueOnce(ride(main(sec)))
      .mockResolvedValueOnce(ride(main(900)))

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(prompts()[1]).toContain(
      `planned 1800s, previous draft measured ${total}s, accepted 1440s to 1980s`
    )
  })

  it('saves over-unders as they are for an athlete with targets in watts', async () => {
    mocks.sportSettings.mockResolvedValue({
      ftp: 250,
      powerZones,
      targetFormatPolicy: { power: { mode: 'watts', preferRange: false } }
    })
    const part = (value: number) => active({ durationSeconds: 120, power: { value, units: '%' } })
    mocks.generateStructuredAnalysis.mockResolvedValue(
      ride({ type: 'Active', name: 'Set', reps: 4, steps: [part(1.05), part(0.9)] })
    )

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(prompts()).toHaveLength(1)
    expect(savedMain().steps).toMatchObject([
      { power: { value: 263, units: 'w' } },
      { power: { value: 225, units: 'w' } }
    ])
  })

  it('adds no duration line for another rejection reason', async () => {
    mocks.generateStructuredAnalysis
      .mockResolvedValueOnce(ride({ type: 'Active', name: 'Set', reps: 3, steps: [main(300)] }))
      .mockResolvedValueOnce(ride(main(900)))

    await run()

    expect(prompts()[1]).toContain('FAILURE:')
    // The answer replaces the first one, so it needs the rules on targets too.
    expect(prompts()[1]).toContain('**TARGETING**')
    expect(prompts()[1]).not.toContain('DURATION:')
  })
})

describe('ad-hoc workout FTP handling', () => {
  beforeEach(() => {
    mocks.generateStructuredAnalysis
      .mockReset()
      .mockResolvedValue({ type: 'Ride', durationMinutes: 30 })
    mocks.sportSettings.mockReset().mockResolvedValue({ ftp: null, powerZones })
  })

  const adHocPrompt = async (ftp: number | null) => {
    mocks.findUser.mockResolvedValue({ ftp })
    await runGenerateAdHocWorkout({ userId: 'user-1', date: '2026-01-09T12:00:00Z' })
    return prompts()[0]!
  }

  it('names no watts without an FTP', async () => {
    const prompt = await adHocPrompt(null)

    expect(prompt).toContain('FTP unknown')
    expect(prompt).not.toMatch(/\d\s*W\b/)
  })

  it('keeps the FTP and watt zones when configured', async () => {
    const prompt = await adHocPrompt(300)

    expect(prompt).toContain('Athlete: FTP 300W.')
    expect(prompt).toContain('140-190 W')
  })
})
