import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../server/utils/db'
import { runAdjustStructuredWorkout } from '../../../trigger/adjust-structured-workout'
import { computeStructuredWorkoutMetrics } from '../../../server/utils/structured-workout-persistence'
import { writeCanonicalPlannedWorkoutStructure } from '../../../server/utils/canonical-planned-workout-write'

const mocks = vi.hoisted(() => ({
  generateStructuredAnalysis: vi.fn(),
  findUsage: vi.fn(),
  templateUpdate: vi.fn(),
  sportSettings: vi.fn(),
  findPlanned: vi.fn(),
  updatePlanned: vi.fn(),
  sync: vi.fn(),
  takeOver: vi.fn(async () => {})
}))

vi.mock('../../../server/utils/intervals-sync', () => ({
  syncPlannedWorkoutToIntervals: mocks.sync
}))

vi.mock('../../../server/utils/canonical-planned-workout-write', () => ({
  writeCanonicalPlannedWorkoutStructure: vi.fn(async () => ({ stale: false }))
}))

vi.mock('../../../server/utils/planned-workout-service', () => ({
  takeOverPlannedWorkout: mocks.takeOver
}))

vi.mock('../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: mocks.generateStructuredAnalysis,
  buildConciseWorkoutSummary: () => '',
  buildWorkoutSummary: () => ''
}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    llmUsage: { findFirst: mocks.findUsage },
    user: { findUnique: vi.fn(async () => null) },
    plannedWorkout: { findUnique: mocks.findPlanned, updateMany: mocks.updatePlanned },
    workoutTemplate: {
      findUnique: vi.fn(async () => ({
        id: 'template-1',
        userId: 'user-1',
        type: 'Ride',
        title: 'Endurance ride',
        durationSec: 1800,
        structuredWorkout: null,
        user: { ftp: null, name: 'Alex Example', nickname: 'Lex' }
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
  runAdjustStructuredWorkout({
    workoutTemplateId: 'template-1',
    adjustments: {},
    generatorOverride: 'legacy_json',
    quotaCheckedAtEnqueue: true
  })

const prompts = () => mocks.generateStructuredAnalysis.mock.calls.map((call) => call[0] as string)
const saved = () => mocks.templateUpdate.mock.calls[0]![0].data
const savedMain = () => saved().structuredWorkout.steps[1]

describe('adjust structured workout allowance on a retried run', () => {
  const requestedAt = '2026-02-15T06:00:00.000Z'
  const attempt = async (attemptNumber: number) => {
    mocks.sportSettings.mockResolvedValue({ ftp: null, powerZones })
    mocks.templateUpdate.mockImplementation(async ({ data }) => data)
    mocks.generateStructuredAnalysis
      .mockReset()
      .mockImplementation(async () => ride(active({ power: { value: 0.7, units: '%' } })))
    await runAdjustStructuredWorkout(
      {
        workoutTemplateId: 'template-1',
        adjustments: {},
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
          operation: 'adjust_structured_workout',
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

describe('adjust structured workout FTP handling', () => {
  beforeEach(() => {
    mocks.generateStructuredAnalysis.mockReset()
    mocks.templateUpdate.mockReset().mockImplementation(async ({ data }) => data)
    mocks.sportSettings
      .mockReset()
      .mockResolvedValue({ ftp: null, powerZones, targetFormatPolicy: singleValue })
  })

  const returns = (structure: unknown) =>
    mocks.generateStructuredAnalysis.mockImplementation(async () => structuredClone(structure))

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

  it.each([{ durationMinutes: 45 }, { intensity: 'hard' }])(
    'saves a template adjusted to %j when nobody edited it',
    async (adjustments) => {
      const template = {
        id: 'template-1',
        userId: 'user-1',
        type: 'Ride',
        title: 'Endurance ride',
        durationSec: adjustments.durationMinutes ? 3600 : 1800,
        workIntensity: 0.6,
        structuredWorkout: null,
        user: { ftp: null }
      }
      vi.mocked(prisma.workoutTemplate.findUnique)
        .mockResolvedValueOnce({ ...template } as any)
        .mockResolvedValueOnce({ ...template } as any)
      const main = active({ power: { value: 0.7, units: '%' } })
      returns(ride(adjustments.durationMinutes ? { ...main, durationSeconds: 1800 } : main))

      await expect(
        runAdjustStructuredWorkout({
          workoutTemplateId: 'template-1',
          adjustments,
          generatorOverride: 'legacy_json',
          quotaCheckedAtEnqueue: true
        } as any)
      ).resolves.toMatchObject({ success: true })
      expect(saved().durationSec).toBe(adjustments.durationMinutes ? 2700 : 1800)
    }
  )

  it('keeps an edit saved between the check and the write', async () => {
    mocks.templateUpdate.mockRejectedValue(Object.assign(new Error('gone'), { code: 'P2025' }))
    returns(ride(active({ power: { value: 0.7, units: '%' } })))

    await expect(run()).resolves.toMatchObject({ success: false, stale: true })
  })

  it('asks for percent or RPE targets and names no watts without an FTP', async () => {
    returns(ride(active({ power: { value: 0.7, units: '%' } })))

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(prompts()).toHaveLength(1)
    expect(prompts()[0]).toContain('- Name: Alex Example\n- Nickname: Lex\n')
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

describe('adjusting a published planned workout (CW-1272)', () => {
  it.each([
    ['succeeded', { synced: true }, { syncStatus: 'SYNCED' }],
    ['failed', { synced: false, error: 'down' }, { syncError: 'down' }]
  ])(
    'records a sync that %s on the revision of the structure write',
    async (_name, syncResult, data) => {
      mocks.sportSettings.mockResolvedValue({ ftp: null, powerZones })
      mocks.generateStructuredAnalysis
        .mockReset()
        .mockImplementation(async () => ride(active({ power: { value: 0.7, units: '%' } })))
      mocks.findPlanned.mockResolvedValue({
        id: 'planned-1',
        userId: 'user-1',
        externalId: '555',
        syncStatus: 'SYNCED',
        structureRevision: 1,
        type: 'Ride',
        title: 'Endurance ride',
        date: new Date('2026-03-16T00:00:00Z'),
        durationSec: 1800,
        structuredWorkout: null,
        user: { ftp: null }
      })
      mocks.updatePlanned.mockReset().mockResolvedValue({ count: 1 })
      mocks.sync.mockResolvedValue(syncResult)

      await runAdjustStructuredWorkout({
        plannedWorkoutId: 'planned-1',
        generationRevision: 3,
        adjustments: {},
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

describe('adjusting a workout the athlete made (CW-1375)', () => {
  const handMade = {
    steps: [
      { type: 'Warmup', name: 'Warm up', durationSeconds: 900, power: { value: 0.5, units: '%' } },
      {
        type: 'Active',
        name: 'Main set',
        reps: 4,
        steps: [
          {
            type: 'Active',
            name: 'Over',
            durationSeconds: 300,
            power: { value: 235, units: 'w' },
            cadence: 95
          },
          { type: 'Rest', durationSeconds: 120, power: { value: 120, units: 'w' } }
        ]
      },
      { type: 'Cooldown', durationSeconds: 1020, power: { value: 0.4, units: '%' } }
    ]
  }
  const planned = {
    id: 'planned-1',
    userId: 'user-1',
    externalId: 'adhoc-1',
    syncStatus: 'LOCAL_ONLY',
    structureRevision: 1,
    type: 'Ride',
    title: 'My intervals',
    date: new Date('2026-03-16T00:00:00Z'),
    durationSec: 3600,
    tss: 90,
    workIntensity: null,
    structuredWorkout: handMade,
    user: { ftp: 250 }
  }
  const answer = ride({
    type: 'Active',
    name: 'Main set',
    reps: 4,
    steps: [
      { type: 'Active', durationSeconds: 300, power: { value: 235, units: 'w' } },
      { type: 'Rest', durationSeconds: 120, power: { value: 120, units: 'w' } }
    ]
  })

  const adjust = (generatorOverride: 'legacy_json' | 'draft_json_v1') =>
    runAdjustStructuredWorkout({
      plannedWorkoutId: 'planned-1',
      generationRevision: 3,
      adjustments: { durationMinutes: 45, feedback: 'Keep the main set' },
      generatorOverride,
      quotaCheckedAtEnqueue: true
    })

  beforeEach(() => {
    mocks.sportSettings.mockReset().mockResolvedValue({ ftp: 250, powerZones })
    mocks.findPlanned.mockReset().mockImplementation(async () => structuredClone(planned))
    mocks.generateStructuredAnalysis.mockReset()
    mocks.sync.mockReset()
    mocks.takeOver.mockReset().mockResolvedValue(undefined)
    vi.mocked(writeCanonicalPlannedWorkoutStructure).mockClear()
  })

  it.each(['legacy_json', 'draft_json_v1'] as const)(
    'gives the %s prompt the saved steps to keep',
    async (generatorMode) => {
      mocks.generateStructuredAnalysis
        .mockRejectedValueOnce(new Error('timeout'))
        .mockImplementation(async () => structuredClone(answer))

      await adjust(generatorMode)

      // The corrective retry replaces the prompt, so it needs the steps as well.
      expect(prompts()).toHaveLength(2)
      for (const prompt of prompts()) {
        expect(prompt).toContain('keep everything else exactly as written')
        expect(prompt).toContain('- 4x Active "Main set":')
        expect(prompt).toContain('- Active "Over" | 5m | 235 W | cadence 95')
        expect(prompt).toContain('Keep the main set')
        expect(prompt).not.toContain('Build the full session from scratch')
        expect(prompt).not.toContain('Create a NEW structure')
      }
      expect(prompts()[0]).toContain('- Duration: 60 minutes\n- Requested duration: 45 minutes')
    }
  )

  it.each([
    ['is saved', false, [['user-1', 'planned-1']]],
    ['came too late', true, []]
  ])(
    'makes the session the athlete’s own only when the adjustment %s',
    async (_c, stale, calls) => {
      mocks.generateStructuredAnalysis.mockImplementation(async () => structuredClone(answer))
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValueOnce({ stale } as any)

      await adjust('legacy_json')

      expect(mocks.takeOver.mock.calls).toEqual(calls)
    }
  )

  it('leaves the session as it is when the adjustment fails', async () => {
    mocks.generateStructuredAnalysis.mockRejectedValue(new Error('no answer'))
    await expect(adjust('legacy_json')).rejects.toThrow()
    expect(mocks.takeOver).not.toHaveBeenCalled()
  })

  it('keeps the day and the title, and changes a load entered by hand like the steps', async () => {
    mocks.generateStructuredAnalysis.mockImplementation(async () => structuredClone(answer))

    await adjust('legacy_json')

    const { extra } = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.calls[0]![0]
    // The steps go from 43 to 39 TSS, the last one with the cool-down that fills the 45 minutes.
    expect(extra).toMatchObject({ tss: 82 })
    expect(extra).not.toHaveProperty('title')
    expect(extra).not.toHaveProperty('date')
  })

  it('leaves the load of a workout that was not set by hand to the steps', async () => {
    const calculated = computeStructuredWorkoutMetrics(handMade, {
      refs: { ftp: 250, lthr: 0, maxHr: 0, thresholdPace: 0 },
      fallbackOrder: ['power', 'heartRate', 'pace', 'rpe']
    })
    mocks.findPlanned.mockResolvedValue({ ...structuredClone(planned), ...calculated })
    mocks.generateStructuredAnalysis.mockImplementation(async () => structuredClone(answer))

    await adjust('legacy_json')

    const { extra } = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.calls[0]![0]
    expect(extra).not.toHaveProperty('tss')
  })
})
