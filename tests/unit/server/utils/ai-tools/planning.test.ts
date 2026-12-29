import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'
import { asSchema } from 'ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { planningTools } from '../../../../../server/utils/ai-tools/planning'
import { enqueuePlannedWorkoutStructureGeneration } from '../../../../../server/utils/planned-workout-structure-trigger'
import { labelTargetUnits } from '../../../../../server/utils/ai-tools/step-target-units'
import { plannedWorkoutRepository } from '../../../../../server/utils/repositories/plannedWorkoutRepository'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { trainingWeekRepository } from '../../../../../server/utils/repositories/trainingWeekRepository'
import { trainingPlanRepository } from '../../../../../server/utils/repositories/trainingPlanRepository'
import { recalculateStressAfterDate } from '../../../../../server/utils/calculate-workout-stress'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import {
  refreshReopenedPlanDay,
  refreshStoredFuelingPlans
} from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import { planService } from '../../../../../server/utils/services/planService'
import { writeCanonicalPlannedWorkoutStructure } from '../../../../../server/utils/canonical-planned-workout-write'
import { hasActiveStructureGenerationRun } from '../../../../../server/utils/structure-generation-run'
import { prisma } from '../../../../../server/utils/db'
import { autoUploadPlannedWorkoutToIntervalsIfEnabled } from '../../../../../server/utils/intervals-sync'
import {
  buildPlannedWorkoutOperationalContext,
  syncManualPlannedWorkoutStructureToIntervalsIfSynced
} from '../../../../../server/utils/planned-workout-manual-structure-edit'
import { updatePlannedWorkoutForUser } from '../../../../../server/utils/planned-workout-service'
import { serializeCanonicalForProvider } from '../../../../../server/utils/canonical-workout-serializer'
import { publishPlannedWorkoutToIntervals } from '../../../../../server/utils/planned-workout-intervals-publish'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    async $transaction(run: any) {
      return run(this)
    },
    $queryRaw: async () => [],
    integration: { findFirst: async () => null },
    workoutStructureGenerationRun: { findFirst: vi.fn(async () => null) },
    plannedWorkout: {
      count: vi.fn(async () => 12),
      findUnique: async () => null,
      findMany: vi.fn(async () => []),
      updateMany: vi.fn(async () => ({ count: 1 }))
    },
    trainingAvailability: { findFirst: vi.fn(async () => null) },
    weeklyTrainingPlan: { findFirst: vi.fn() },
    trainingPlan: { findUnique: vi.fn(async () => null) },
    user: { findUnique: async () => ({ defaultWorkoutStartTime: '06:00' }) }
  }
}))

vi.mock('../../../../../server/utils/planned-workout-structure-trigger', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../../server/utils/planned-workout-structure-trigger')
    >()
  return {
    ...actual,
    enqueuePlannedWorkoutStructureGeneration: vi.fn(actual.enqueuePlannedWorkoutStructureGeneration)
  }
})

vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: async () => true
}))

vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  refreshReopenedPlanDay: vi.fn(),
  refreshStoredFuelingPlans: vi.fn()
}))

vi.mock('../../../../../server/utils/planned-workout-intervals-publish', () => ({
  publishPlannedWorkoutToIntervals: vi.fn()
}))

vi.mock('../../../../../server/utils/planned-workout-service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  updatePlannedWorkoutForUser: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: {
    getById: vi.fn(),
    getActive: vi.fn(),
    update: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/services/planService', () => ({
  planService: {
    replanStructure: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    getById: vi.fn(),
    update: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    delete: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/trainingWeekRepository', () => ({
  trainingWeekRepository: {
    getById: vi.fn(),
    update: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getById: vi.fn(),
    delete: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlanForDate: vi.fn(),
    refreshFuelingPlanForWorkout: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/canonical-planned-workout-write', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  writeCanonicalPlannedWorkoutStructure: vi.fn()
}))

vi.mock('../../../../../server/utils/intervals-sync', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  autoUploadPlannedWorkoutToIntervalsIfEnabled: vi.fn(async () => ({
    attempted: false,
    synced: false
  }))
}))

vi.mock('../../../../../server/utils/structure-generation-run', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hasActiveStructureGenerationRun: vi.fn()
}))

vi.mock('../../../../../server/utils/planned-workout-manual-structure-edit', async () => {
  const actual = await vi.importActual<
    typeof import('../../../../../server/utils/planned-workout-manual-structure-edit')
  >('../../../../../server/utils/planned-workout-manual-structure-edit')
  return {
    ...actual,
    buildPlannedWorkoutOperationalContext: vi.fn(),
    syncManualPlannedWorkoutStructureToIntervalsIfSynced: vi.fn()
  }
})

describe('planningTools', () => {
  const userId = 'user-123'
  const timezone = 'UTC'
  const tools = planningTools(userId, timezone, { aiRequireToolApproval: false } as any)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(false)
    vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
      synced: false,
      sync_status: 'PENDING'
    })
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      ftp: 250,
      lthr: 168,
      maxHr: 185,
      thresholdPace: 2.345,
      hrZones: [],
      powerZones: [],
      paceZones: [],
      targetPolicy: {
        primaryMetric: 'power',
        fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
        strictPrimary: true,
        allowMixedTargetsPerStep: false,
        defaultTargetStyle: 'range',
        preferRangesForSteady: true
      },
      targetFormatPolicy: {
        heartRate: { mode: 'percentLthr', preferRange: true },
        power: { mode: 'percentFtp', preferRange: true },
        pace: { mode: 'percentPace', preferRange: true },
        cadence: { mode: 'rpm' }
      }
    } as any)
  })

  describe('get_planned_workout_structure', () => {
    it('returns structure payload when found', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-1',
        title: 'VO2 Session',
        date: new Date('2026-02-20T00:00:00Z'),
        type: 'Ride',
        durationSec: 3600,
        updatedAt: new Date('2026-02-14T12:00:00Z'),
        structuredWorkout: {
          description: 'VO2 repeats',
          steps: [{ type: 'Warmup', name: '10m easy' }]
        }
      } as any)

      const result = await tools.get_planned_workout_structure.execute(
        { workout_id: 'pw-1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(plannedWorkoutRepository.getById).toHaveBeenCalledWith('pw-1', userId, {
        select: {
          id: true,
          title: true,
          date: true,
          type: true,
          durationSec: true,
          distanceMeters: true,
          structuredWorkout: true,
          structureRevision: true,
          updatedAt: true
        }
      })
      expect(result).toEqual(
        expect.objectContaining({
          success: true,
          workout_id: 'pw-1',
          has_structure: true,
          structured_workout: expect.any(Object)
        })
      )
    })

    it('omits zoneProfileSnapshot from chat structure payloads', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-1',
        title: 'VO2 Session',
        date: new Date('2026-02-20T00:00:00Z'),
        type: 'Ride',
        durationSec: 3600,
        updatedAt: new Date('2026-02-14T12:00:00Z'),
        structuredWorkout: {
          description: 'VO2 repeats',
          zoneProfileSnapshot: { power: { unit: 'watts', ranges: [] } },
          steps: [
            {
              type: 'Warmup',
              name: '10m easy',
              stroke: 'Free',
              targetSplit: 'x'.repeat(300),
              pace: {
                metric: 'pace',
                units: 'm/s',
                range: { start: 2.5, end: 3.0 },
                rangeMps: { min: 2.5, max: 3.0 },
                relativeToThreshold: { min: 0.6, max: 0.7 }
              }
            }
          ]
        }
      } as any)

      const result: any = await tools.get_planned_workout_structure.execute(
        { workout_id: 'pw-1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result.structured_workout.zoneProfileSnapshot).toBeUndefined()
      expect(result.structured_workout.steps[0].stroke).toBe('Free')
      expect(result.structured_workout.steps[0].pace.rangeMps).toBeUndefined()
      expect(result.structured_workout.steps[0].targetSplit.endsWith('...')).toBe(true)
      expect(result.structured_workout.steps[0].targetSplit.length).toBeLessThanOrEqual(240)
    })

    it('returns not found error for unknown workout', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(null)

      const result = await tools.get_planned_workout_structure.execute(
        { workout_id: 'missing' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({ error: 'Planned workout not found' })
    })
  })

  describe('update_training_week', () => {
    it('moves the TSS target along with a new volume (CW-1196)', async () => {
      const week = {
        id: 'tw-1',
        startDate: new Date('2026-03-09T00:00:00Z'),
        endDate: new Date('2026-03-15T00:00:00Z'),
        tssTarget: 250,
        volumeTargetMinutes: 300,
        block: { plan: { id: 'plan-1', userId } }
      }
      vi.mocked(trainingWeekRepository.getById).mockResolvedValue(week as any)
      vi.mocked(trainingWeekRepository.update).mockResolvedValue(week as any)

      await tools.update_training_week.execute(
        { week_id: 'tw-1', volume_target_minutes: 600 },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(trainingWeekRepository.update).toHaveBeenCalledWith('tw-1', {
        volumeTargetMinutes: 600,
        tssTarget: 500
      })
    })

    it('requires approval', async () => {
      await expect((tools.update_training_week.needsApproval as any)?.()).resolves.toBe(true)
    })

    it('updates a training week directly by week id', async () => {
      vi.mocked(trainingWeekRepository.getById).mockResolvedValue({
        id: 'tw-1',
        weekNumber: 2,
        startDate: new Date('2026-03-09T00:00:00Z'),
        endDate: new Date('2026-03-15T00:00:00Z'),
        tssTarget: 420,
        volumeTargetMinutes: 510,
        focusKey: 'tempo',
        focusLabel: 'Tempo Build',
        isRecovery: false,
        block: {
          plan: {
            id: 'plan-1',
            userId,
            status: 'ACTIVE',
            name: 'Spring Build'
          }
        }
      } as any)
      vi.mocked(trainingWeekRepository.update).mockResolvedValue({
        id: 'tw-1',
        weekNumber: 2,
        startDate: new Date('2026-03-09T00:00:00Z'),
        endDate: new Date('2026-03-15T00:00:00Z'),
        tssTarget: 480,
        volumeTargetMinutes: 540,
        focusKey: 'threshold',
        focusLabel: 'Threshold Build',
        isRecovery: false
      } as any)

      const result = await tools.update_training_week.execute(
        {
          week_id: 'tw-1',
          tss_target: 480,
          volume_target_minutes: 540,
          focus_key: 'threshold',
          focus_label: 'Threshold Build'
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(trainingWeekRepository.getById).toHaveBeenCalledWith('tw-1', {
        include: {
          block: {
            include: {
              plan: {
                select: {
                  id: true,
                  userId: true,
                  status: true,
                  name: true
                }
              }
            }
          }
        }
      })
      expect(trainingWeekRepository.update).toHaveBeenCalledWith(
        'tw-1',
        expect.objectContaining({
          tssTarget: 480,
          volumeTargetMinutes: 540,
          focusKey: 'threshold',
          focusLabel: 'Threshold Build'
        })
      )
      expect(result).toEqual(
        expect.objectContaining({
          success: true,
          week: expect.objectContaining({
            id: 'tw-1',
            tss_target: 480,
            volume_target_minutes: 540,
            plan_id: 'plan-1'
          })
        })
      )
    })

    it('resolves the training week from a planned workout id', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-1',
        title: 'Long Ride',
        trainingWeekId: 'tw-2'
      } as any)
      vi.mocked(trainingWeekRepository.getById).mockResolvedValue({
        id: 'tw-2',
        block: {
          plan: {
            id: 'plan-2',
            userId,
            status: 'ACTIVE',
            name: null
          }
        }
      } as any)
      vi.mocked(trainingWeekRepository.update).mockResolvedValue({
        id: 'tw-2',
        weekNumber: 3,
        startDate: new Date('2026-03-16T00:00:00Z'),
        endDate: new Date('2026-03-22T00:00:00Z'),
        tssTarget: 360,
        volumeTargetMinutes: 420,
        focusKey: null,
        focusLabel: null,
        isRecovery: true
      } as any)

      const result = await tools.update_training_week.execute(
        {
          workout_id: 'pw-1',
          is_recovery: true,
          tss_target: 360
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(plannedWorkoutRepository.getById).toHaveBeenCalledWith('pw-1', userId, {
        select: {
          id: true,
          title: true,
          trainingWeekId: true
        }
      })
      expect(trainingWeekRepository.update).toHaveBeenCalledWith(
        'tw-2',
        expect.objectContaining({
          isRecovery: true,
          tssTarget: 360
        })
      )
      expect(result).toEqual(
        expect.objectContaining({
          success: true,
          week: expect.objectContaining({
            id: 'tw-2',
            is_recovery: true,
            tss_target: 360
          })
        })
      )
    })

    it('rejects updates without fields', async () => {
      const result = await tools.update_training_week.execute(
        {
          week_id: 'tw-1'
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual(
        expect.objectContaining({
          success: false,
          error: expect.stringContaining('No training week fields provided')
        })
      )
      expect(trainingWeekRepository.update).not.toHaveBeenCalled()
    })
  })

  describe('set_planned_workout_structure', () => {
    it('accepts common step type aliases at the schema boundary', () => {
      const schema = tools.set_planned_workout_structure.inputSchema as any

      const parsed = schema.parse({
        workout_id: 'pw-alias',
        structured_workout: {
          steps: [
            { type: 'warmup', name: 'Easy start' },
            { type: 'interval', name: 'Main set' },
            { type: 'repeat', repeat: 4, steps: [{ type: 'active', name: 'On' }] },
            { type: 'cooldown', name: 'Easy finish' },
            { type: 'recovery', name: 'Between sets' }
          ]
        }
      })

      expect(parsed.structured_workout.steps).toEqual([
        expect.objectContaining({ type: 'Warmup', name: 'Easy start' }),
        expect.objectContaining({ type: 'Active', name: 'Main set' }),
        expect.objectContaining({
          type: undefined,
          repeat: 4,
          steps: [expect.objectContaining({ type: 'Active', name: 'On' })]
        }),
        expect.objectContaining({ type: 'Cooldown', name: 'Easy finish' }),
        expect.objectContaining({ type: 'Rest', name: 'Between sets' })
      ])
    })

    it('accepts a strength structure of blocks alone', () => {
      const schema = tools.set_planned_workout_structure.inputSchema as any
      const blocks = [{ type: 'single_exercise', steps: [{ name: 'Plank' }] }]

      const parsed = schema.parse({ workout_id: 'pw-1', structured_workout: { blocks } })

      expect(parsed.structured_workout.blocks).toEqual(blocks)
    })

    it('tells the model to name the unit of a target, and reads other spellings', async () => {
      const schema = tools.set_planned_workout_structure.inputSchema as any
      const { properties } = (await asSchema(schema).jsonSchema) as any
      const step = properties.structured_workout.properties.steps.items
      for (const { power, heartRate } of [
        step.properties,
        step.properties.steps.items.properties
      ]) {
        expect(Object.keys(power.properties)).toEqual(['value', 'range', 'units'])
        expect(Object.keys(heartRate.properties)).toEqual(['value', 'range', 'units'])
      }

      const read = (power: unknown) =>
        schema.parse({ workout_id: 'pw-1', structured_workout: { steps: [{ power }] } })
          .structured_workout.steps[0].power
      expect(read({ unit: '%', value: '95' })).toEqual({ units: '%', value: 95 })
      expect(read({ units: '%', range: [88, 94], value: null })).toEqual({
        units: '%',
        range: { start: 88, end: 94 }
      })
      expect(read({ mode: 'percentFtp', value: 95 })).toEqual({ mode: 'percentFtp', value: 95 })
      expect(read(undefined)).toBeUndefined()

      const labelled = (power: unknown) => {
        const step = { power: read(power) }
        return labelTargetUnits({ steps: [step] }) ?? step.power
      }
      expect(labelled({ value: '95%' })).toEqual({ units: '%', value: 95 })
      expect(labelled({ value: '95%', units: 'w' })).toContain('has no known units')
    })

    describe('units of the targets', () => {
      const setTargets = async (step: any, user: any = { ftp: null, lthr: null, maxHr: null }) => {
        vi.mocked(writeCanonicalPlannedWorkoutStructure).mockClear()
        vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(null as any)
        vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
          id: 'pw-1',
          syncStatus: 'LOCAL_ONLY',
          type: 'Ride',
          durationSec: 3600,
          structuredWorkout: null,
          user
        } as any)
        vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
          workout: { id: 'pw-1', type: 'Ride', structuredWorkout: {} }
        } as any)
        const steps = [{ reps: 4, steps: [{ type: 'Active', durationSeconds: 480, ...step }] }]
        const result: any = await tools.set_planned_workout_structure.execute(
          { workout_id: 'pw-1', structured_workout: { steps } },
          { toolCallId: '1', messages: [], context: {} }
        )
        const call = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.lastCall
        return { result, step: (call?.[0] as any)?.structure?.steps[0].steps[0] }
      }

      it.each([
        ['no FTP', null],
        ['an FTP', 250]
      ])('keeps 95 %% of FTP a percentage with %s', async (_name, ftp) => {
        const { step } = await setTargets(
          { power: { mode: 'percentFtp', value: 95 } },
          { ftp, lthr: null, maxHr: null }
        )

        expect(step.power.units).toBe('%')
        const { value, range } = step.power
        expect(range ? (range.start + range.end) / 2 : value).toBeCloseTo(0.95, 2)
      })

      it('keeps watts', async () => {
        const { step } = await setTargets({ power: { units: 'watts', value: 210 } })
        expect(step.power).toMatchObject({ units: 'w', value: 210 })
      })

      it.each([{ power: { value: 95 } }, { heartRate: { range: { start: 80, end: 85 } } }])(
        'saves nothing when the units are missing: %j',
        async (target) => {
          const { result, step } = await setTargets(target)
          expect(result).toMatchObject({ success: false, error: expect.stringContaining('units') })
          expect(step).toBeUndefined()
        }
      )
    })

    describe('intervals sent as exercises', () => {
      const setStructure = async (type: string, exercises: any[]) => {
        vi.mocked(writeCanonicalPlannedWorkoutStructure).mockClear()
        vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
          id: 'pw-1',
          syncStatus: 'LOCAL_ONLY',
          type,
          durationSec: 3600,
          structuredWorkout: null,
          user: { ftp: 250, lthr: 168, maxHr: 185 }
        } as any)
        vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
          workout: { id: 'pw-1', type, structuredWorkout: {} }
        } as any)
        vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
          synced: false,
          sync_status: 'LOCAL_ONLY'
        })
        const result: any = await tools.set_planned_workout_structure.execute(
          { workout_id: 'pw-1', structured_workout: { exercises } },
          { toolCallId: '1', messages: [], context: {} }
        )
        const call = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.lastCall
        return { result, structure: (call?.[0] as any)?.structure }
      }

      it.each(['Ride', 'VirtualRide', 'Run', 'Swim'])(
        'saves nothing for a %s and asks for steps',
        async (type) => {
          const { result, structure } = await setStructure(type, [
            { type: 'Warmup', durationSeconds: 600 },
            { reps: 3, steps: [{ type: 'Active', durationSeconds: 480 }] }
          ])

          expect(result).toMatchObject({ success: false, error: expect.stringContaining('steps') })
          expect(structure).toBeUndefined()
        }
      )

      it.each(['WeightTraining', 'Gym', 'Strength', 'Yoga'])(
        'saves the exercises of a %s workout',
        async (type) => {
          const { result, structure } = await setStructure(type, [
            { name: 'Plank', sets: 3, duration: 60 }
          ])

          expect(result.success).toBe(true)
          expect(structure.exercises).toHaveLength(1)
        }
      )
    })

    it('updates structure and marks sync pending for synced workouts', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-1',
        title: 'Tempo',
        description: 'Hard',
        syncStatus: 'SYNCED',
        type: 'Ride',
        durationSec: 3600,
        structuredWorkout: {
          source: 'AI_GENERATION',
          zoneProfileSnapshot: { thresholds: { ftp: 250 } }
        },
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: {
          id: 'pw-1',
          title: 'Tempo',
          description: 'Hard',
          type: 'Ride',
          structuredWorkout: {
            description: 'Updated structure',
            steps: [{ type: 'Active', name: '4x5m' }]
          }
        }
      } as any)
      vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
        synced: true,
        sync_status: 'SYNCED'
      })

      const result = await tools.set_planned_workout_structure.execute(
        {
          workout_id: 'pw-1',
          structured_workout: {
            description: 'Updated structure',
            steps: [{ type: 'Active', name: '4x5m' }]
          }
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(writeCanonicalPlannedWorkoutStructure).toHaveBeenCalledWith(
        expect.objectContaining({
          plannedWorkoutId: 'pw-1',
          preservePlannedDuration: 3600
        })
      )
      expect(result).toEqual(
        expect.objectContaining({
          success: true,
          workout_id: 'pw-1',
          status: 'SYNCED',
          intervals_synced: true
        })
      )
    })

    it('keeps LOCAL_ONLY status for local workouts', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-local',
        title: 'Easy',
        syncStatus: 'LOCAL_ONLY',
        type: 'Ride',
        durationSec: 1800,
        structuredWorkout: null,
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: {
          id: 'pw-local',
          title: 'Easy',
          type: 'Ride',
          structuredWorkout: { steps: [{ type: 'Warmup', name: '10m' }] }
        }
      } as any)
      vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
        synced: false,
        sync_status: 'LOCAL_ONLY'
      })

      const result = await tools.set_planned_workout_structure.execute(
        {
          workout_id: 'pw-local',
          structured_workout: { steps: [{ type: 'Warmup', name: '10m' }] }
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual(
        expect.objectContaining({
          status: 'LOCAL_ONLY',
          intervals_synced: false
        })
      )
    })

    it('normalizes legacy repeat fields into reps', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-repeat',
        title: 'Repeats',
        syncStatus: 'SYNCED',
        type: 'Ride',
        durationSec: 2400,
        structuredWorkout: null,
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: {
          id: 'pw-repeat',
          structuredWorkout: {
            steps: [{ name: 'Main Set', steps: [{ name: 'On' }], reps: 4 }]
          }
        }
      } as any)

      await tools.set_planned_workout_structure.execute(
        {
          workout_id: 'pw-repeat',
          structured_workout: {
            steps: [{ name: 'Main Set', steps: [{ name: 'On' }], type: 'Repeat', repeat: 4 }]
          }
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(writeCanonicalPlannedWorkoutStructure).toHaveBeenCalledWith(
        expect.objectContaining({
          structure: expect.objectContaining({
            steps: [
              expect.objectContaining({
                reps: 4
              })
            ]
          })
        })
      )
    })

    it('rejects the edit when a structure generation run is active for the workout', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-inflight',
        title: 'Tempo',
        syncStatus: 'SYNCED',
        type: 'Ride',
        durationSec: 3600,
        structuredWorkout: {
          description: 'Existing',
          steps: [{ type: 'Active', name: 'Main' }]
        },
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)
      vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(true)

      const result = await tools.set_planned_workout_structure.execute(
        {
          workout_id: 'pw-inflight',
          structured_workout: {
            description: 'Updated',
            steps: [{ type: 'Active', name: 'Main updated' }]
          }
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(hasActiveStructureGenerationRun).toHaveBeenCalledWith('pw-inflight')
      expect(result).toEqual({
        success: false,
        structure_job_in_flight: true,
        error:
          'Structure generation or adjustment is already running for this workout. Wait for it to finish before editing structure directly.'
      })
      expect(writeCanonicalPlannedWorkoutStructure).not.toHaveBeenCalled()
      expect(sportSettingsRepository.getForActivityType).not.toHaveBeenCalled()
    })

    it('puts named steps in the place of a first generation and publishes them', async () => {
      const workout = {
        id: 'pw-new',
        syncStatus: 'LOCAL_ONLY',
        type: 'Ride',
        durationSec: 3600,
        structuredWorkout: null,
        user: { ftp: 250, lthr: null, maxHr: null }
      }
      const published = { ...workout, externalId: 'event-1', syncStatus: 'SYNCED' }
      vi.mocked(plannedWorkoutRepository.getById)
        .mockResolvedValueOnce(workout as any)
        .mockResolvedValueOnce(published as any)
      vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(true)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({ workout } as any)
      vi.mocked(autoUploadPlannedWorkoutToIntervalsIfEnabled).mockResolvedValue({
        attempted: true,
        synced: true
      })

      const result: any = await tools.set_planned_workout_structure.execute(
        {
          workout_id: 'pw-new',
          structured_workout: {
            steps: [
              {
                reps: 5,
                steps: [
                  { type: 'Active', durationSeconds: 180, power: { value: 110, units: '%' } },
                  { type: 'Rest', durationSeconds: 180, power: { value: 50, units: '%' } }
                ]
              }
            ]
          }
        } as any,
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result.success).toBe(true)
      const { structure } = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock
        .lastCall![0] as any
      expect(structure.steps[0]).toMatchObject({ reps: 5 })
      expect(syncManualPlannedWorkoutStructureToIntervalsIfSynced).toHaveBeenCalledWith(
        expect.objectContaining({ priorSyncStatus: 'SYNCED', updatedWorkout: published })
      )
      // The event was created, but its steps were not sent.
      expect(prisma.plannedWorkout.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: { syncStatus: 'PENDING' } })
      )
    })

    it('leaves the workout to a first generation that saved its steps meanwhile', async () => {
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockClear()
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-new',
        syncStatus: 'LOCAL_ONLY',
        type: 'Ride',
        durationSec: 3600,
        structuredWorkout: null,
        structureRevision: 0,
        user: { ftp: 250, lthr: null, maxHr: null }
      } as any)
      vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(true)
      vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValueOnce({ count: 0 })

      const result: any = await tools.set_planned_workout_structure.execute(
        {
          workout_id: 'pw-new',
          structured_workout: { steps: [{ type: 'Active', durationSeconds: 180 }] }
        } as any,
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({ success: false, structure_job_in_flight: true })
      expect(writeCanonicalPlannedWorkoutStructure).not.toHaveBeenCalled()
    })

    it('recomputes planned duration when steps have known durations and preserves it for strength', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-timed',
        title: 'Intervals',
        syncStatus: 'LOCAL_ONLY',
        type: 'Ride',
        durationSec: 3600,
        structuredWorkout: null,
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: { id: 'pw-timed', type: 'Ride', durationSec: 2400, structuredWorkout: {} }
      } as any)
      vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
        synced: false,
        sync_status: 'LOCAL_ONLY'
      })

      await tools.set_planned_workout_structure.execute(
        {
          workout_id: 'pw-timed',
          structured_workout: {
            steps: [
              { type: 'Warmup', durationSeconds: 600, power: { value: 60, units: '%' } },
              { type: 'Active', durationSeconds: 1200, power: { value: 95, units: '%' } },
              { type: 'Cooldown', durationSeconds: 600, power: { value: 55, units: '%' } }
            ]
          }
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(writeCanonicalPlannedWorkoutStructure).toHaveBeenLastCalledWith(
        expect.objectContaining({
          plannedWorkoutId: 'pw-timed',
          workoutType: 'Ride',
          preservePlannedDuration: null
        })
      )

      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-strength',
        title: 'Lift',
        syncStatus: 'LOCAL_ONLY',
        type: 'WeightTraining',
        durationSec: 1800,
        structuredWorkout: null,
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: { id: 'pw-strength', type: 'WeightTraining', durationSec: 1800 }
      } as any)

      await tools.set_planned_workout_structure.execute(
        {
          workout_id: 'pw-strength',
          structured_workout: {
            exercises: [{ name: 'Squat', sets: 3, reps: 8 }]
          }
        },
        { toolCallId: '2', messages: [], context: {} }
      )

      expect(writeCanonicalPlannedWorkoutStructure).toHaveBeenLastCalledWith(
        expect.objectContaining({
          plannedWorkoutId: 'pw-strength',
          workoutType: 'WeightTraining',
          preservePlannedDuration: 1800
        })
      )
    })
  })

  it.each(['set_planned_workout_structure', 'patch_planned_workout_structure'] as const)(
    'reports a committed %s when publishing fails',
    async (name) => {
      const steps = [{ type: 'Active', durationSeconds: 600 }]
      const workout = {
        id: 'w',
        date: new Date(),
        type: 'Ride',
        structureRevision: 1,
        syncStatus: 'SYNCED',
        structuredWorkout: { steps },
        user: { ftp: 250 }
      }
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValueOnce(workout as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValueOnce({
        workout: { ...workout, structureRevision: 2 }
      } as any)
      vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockRejectedValueOnce(
        new Error('offline')
      )
      const result = await tools[name].execute!(
        {
          workout_id: 'w',
          structure_revision: 1,
          structured_workout: { steps },
          operations: [{ op: 'add', path: 'steps.1', value: steps[0] }]
        } as any,
        { toolCallId: '1', messages: [] } as any
      )
      expect(result).toMatchObject({
        success: true,
        status: 'PENDING',
        intervals_synced: false,
        structure_revision: 2,
        message: expect.stringMatching(/pending/i)
      })
      expect(writeCanonicalPlannedWorkoutStructure).toHaveBeenCalledOnce()
    }
  )
  it('keeps the intervals of a ride that also comes with strength blocks', async () => {
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
      id: 'pw-ride',
      syncStatus: 'LOCAL_ONLY',
      type: 'Ride',
      durationSec: 1800,
      structuredWorkout: null,
      user: { ftp: 250, lthr: null, maxHr: null }
    } as any)
    vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
      workout: { id: 'pw-ride', type: 'Ride', structuredWorkout: {} }
    } as any)

    await tools.set_planned_workout_structure.execute(
      {
        workout_id: 'pw-ride',
        structured_workout: {
          steps: [{ type: 'Active', name: 'Endurance', durationSeconds: 1800 }],
          blocks: [{ type: 'warmup', steps: [{ name: 'Leg swings' }] }]
        }
      } as any,
      { toolCallId: '1', messages: [], context: {} }
    )

    const { structure } = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.lastCall![0] as any
    expect(structure.steps).toMatchObject([{ name: 'Endurance' }])
    expect(structure).not.toHaveProperty('blocks')
  })

  describe('patch_planned_workout_structure', () => {
    it('writes a patched exercise weight to the set rows', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-gym',
        syncStatus: 'LOCAL_ONLY',
        type: 'WeightTraining',
        durationSec: 1800,
        structuredWorkout: {
          blocks: [
            {
              id: 'b1',
              type: 'single_exercise',
              title: 'Main',
              steps: [{ id: 's1', name: 'Squat', setRows: [{ value: '8', loadValue: '40' }] }]
            }
          ],
          exercises: [{ id: 's1', name: 'Squat', group: 'Main', weight: '40' }]
        },
        user: { ftp: null, lthr: null, maxHr: null }
      } as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: { id: 'pw-gym', type: 'WeightTraining', structuredWorkout: {} }
      } as any)

      await tools.patch_planned_workout_structure.execute(
        {
          workout_id: 'pw-gym',
          operations: [{ op: 'replace', path: 'exercises.0.weight', value: '50' }]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      const { structure } = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock
        .lastCall![0] as any
      expect(structure.blocks[0].steps[0].setRows[0].loadValue).toBe('50')
      expect(structure.exercises[0].weight).toBe('50')
    })

    it('keeps a patched percentage a percentage without an FTP', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(null as any)
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-1',
        syncStatus: 'LOCAL_ONLY',
        type: 'Ride',
        durationSec: 3600,
        structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 480 }] },
        user: { ftp: null, lthr: null, maxHr: null }
      } as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: { id: 'pw-1', type: 'Ride', structuredWorkout: {} }
      } as any)

      await tools.patch_planned_workout_structure.execute(
        {
          workout_id: 'pw-1',
          operations: [
            { op: 'add', path: 'steps.0.power', value: { mode: 'percentFtp', value: 95 } }
          ]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      const call = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.lastCall
      expect((call?.[0] as any).structure.steps[0].power.units).toBe('%')
    })

    it('recomputes planned duration when patched steps have known durations', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-patch-timed',
        title: 'Patch duration test',
        syncStatus: 'LOCAL_ONLY',
        type: 'Ride',
        durationSec: 1800,
        structuredWorkout: {
          steps: [
            { type: 'Warmup', durationSeconds: 600, power: { value: 60, units: '%' } },
            { type: 'Active', durationSeconds: 1200, power: { value: 90, units: '%' } }
          ]
        },
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: { id: 'pw-patch-timed', type: 'Ride', durationSec: 2100, structuredWorkout: {} }
      } as any)
      vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
        synced: false,
        sync_status: 'LOCAL_ONLY'
      })

      const result = await tools.patch_planned_workout_structure.execute(
        {
          workout_id: 'pw-patch-timed',
          operations: [{ op: 'replace', path: 'steps.0.durationSeconds', value: 900 }]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({ success: true })
      expect(writeCanonicalPlannedWorkoutStructure).toHaveBeenLastCalledWith(
        expect.objectContaining({
          plannedWorkoutId: 'pw-patch-timed',
          workoutType: 'Ride',
          preservePlannedDuration: null
        })
      )
    })

    it('replaces a nested step field', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-1',
        title: 'Patch test',
        syncStatus: 'SYNCED',
        type: 'Ride',
        durationSec: 3600,
        structuredWorkout: {
          steps: [{ type: 'Warmup', name: 'Easy start' }],
          coachInstructions: 'Old'
        },
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)

      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: {
          id: 'pw-1',
          title: 'Patch test',
          type: 'Ride',
          structuredWorkout: {
            steps: [{ type: 'Warmup', name: 'Revised warmup' }],
            coachInstructions: 'Old'
          }
        }
      } as any)

      const result = await tools.patch_planned_workout_structure.execute(
        {
          workout_id: 'pw-1',
          operations: [{ op: 'replace', path: 'steps.0.name', value: 'Revised warmup' }]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(writeCanonicalPlannedWorkoutStructure).toHaveBeenCalledWith(
        expect.objectContaining({
          plannedWorkoutId: 'pw-1',
          preservePlannedDuration: 3600
        })
      )
      expect(result).toEqual(
        expect.objectContaining({
          success: true,
          applied_operations: 1,
          status: 'PENDING'
        })
      )
    })

    it('adds and removes items in arrays', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-2',
        title: 'Strength',
        syncStatus: 'LOCAL_ONLY',
        type: 'WeightTraining',
        durationSec: 1800,
        structuredWorkout: {
          messages: ['A', 'B'],
          exercises: [{ name: 'Squat' }]
        },
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)

      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: {
          id: 'pw-2',
          structuredWorkout: {
            messages: ['A', 'C'],
            exercises: [{ name: 'Squat' }, { name: 'Lunge' }]
          }
        }
      } as any)
      vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
        synced: false,
        sync_status: 'LOCAL_ONLY'
      })

      const result = await tools.patch_planned_workout_structure.execute(
        {
          workout_id: 'pw-2',
          operations: [
            { op: 'remove', path: 'messages.1' },
            { op: 'add', path: 'messages.1', value: 'C' },
            { op: 'add', path: 'exercises.1', value: { name: 'Lunge' } }
          ]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual(
        expect.objectContaining({
          success: true,
          status: 'LOCAL_ONLY',
          applied_operations: 3
        })
      )
    })

    it('returns error when structure is missing', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-3',
        syncStatus: 'SYNCED',
        structuredWorkout: null
      } as any)

      const result = await tools.patch_planned_workout_structure.execute(
        {
          workout_id: 'pw-3',
          operations: [{ op: 'replace', path: 'steps.0.name', value: 'x' }]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({
        success: false,
        error: 'No structured workout exists yet. Use generate or set first.'
      })
    })

    it('returns error for invalid patch path', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-4',
        syncStatus: 'SYNCED',
        structuredWorkout: { steps: [{ type: 'Warmup', name: 'Easy' }] }
      } as any)

      const result = await tools.patch_planned_workout_structure.execute(
        {
          workout_id: 'pw-4',
          operations: [{ op: 'replace', path: 'steps.99.name', value: 'x' }]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual(
        expect.objectContaining({
          success: false,
          error: expect.stringContaining('out of bounds')
        })
      )
      expect(plannedWorkoutRepository.update).not.toHaveBeenCalled()
    })

    it('normalizes repeat field after patch operations', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-5',
        title: 'Repeat patch',
        syncStatus: 'SYNCED',
        type: 'Ride',
        durationSec: 2400,
        structuredWorkout: {
          steps: [{ type: 'Active', name: 'Main', steps: [{ type: 'Active', name: 'Work' }] }]
        },
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)

      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: {
          id: 'pw-5',
          structuredWorkout: {
            steps: [
              { type: 'Active', name: 'Main', steps: [{ type: 'Active', name: 'Work' }], reps: 4 }
            ]
          }
        }
      } as any)

      await tools.patch_planned_workout_structure.execute(
        {
          workout_id: 'pw-5',
          operations: [{ op: 'add', path: 'steps.0.repeat', value: 4 }]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(writeCanonicalPlannedWorkoutStructure).toHaveBeenCalledWith(
        expect.objectContaining({
          structure: expect.objectContaining({
            steps: [
              expect.objectContaining({
                reps: 4
              })
            ]
          })
        })
      )
    })

    it('rejects the patch when a structure generation run is active for the workout', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-inflight',
        title: 'Patch test',
        syncStatus: 'SYNCED',
        type: 'Ride',
        durationSec: 3600,
        structuredWorkout: {
          steps: [{ type: 'Warmup', name: 'Easy start' }],
          coachInstructions: 'Old'
        },
        user: { ftp: 250, lthr: 168, maxHr: 185 }
      } as any)
      vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(true)

      const result = await tools.patch_planned_workout_structure.execute(
        {
          workout_id: 'pw-inflight',
          operations: [{ op: 'replace', path: 'steps.0.name', value: 'Revised warmup' }]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(hasActiveStructureGenerationRun).toHaveBeenCalledWith('pw-inflight')
      expect(result).toEqual({
        success: false,
        structure_job_in_flight: true,
        error:
          'Structure generation or adjustment is already running for this workout. Wait for it to finish before editing structure directly.'
      })
      expect(writeCanonicalPlannedWorkoutStructure).not.toHaveBeenCalled()
      expect(plannedWorkoutRepository.update).not.toHaveBeenCalled()
    })
  })

  describe('get_planned_workout_details', () => {
    it('returns operational context for conflict and staleness awareness', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-details',
        title: 'Threshold',
        date: new Date('2026-02-20T00:00:00Z'),
        type: 'Ride',
        durationSec: 3600,
        syncStatus: 'SYNCED',
        completionStatus: 'PENDING',
        structuredWorkout: { source: 'AI_GENERATION', diagnostics: [] },
        syncConflict: true,
        pendingRemoteStructuredWorkout: { steps: [] },
        user: { ftp: 260 },
        trainingWeek: null
      } as any)
      vi.mocked(buildPlannedWorkoutOperationalContext).mockResolvedValue({
        sync_conflict: true,
        has_pending_remote_structure: true,
        structure_generation_in_flight: false,
        settings_staleness: {
          stale: true,
          reasons: ['ftp_changed'],
          snapshotProfileId: 'a',
          liveProfileId: 'b'
        },
        has_unresolved_targets: false,
        structure_source: 'AI_GENERATION',
        unresolved_diagnostics_count: 0
      })

      const result = await tools.get_planned_workout_details.execute(
        { workout_id: 'pw-details' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual(
        expect.objectContaining({
          success: true,
          sync_conflict: true,
          has_pending_remote_structure: true,
          structure_generation_in_flight: false,
          settings_staleness: expect.objectContaining({ stale: true }),
          structure_source: 'AI_GENERATION'
        })
      )
    })
  })

  describe('publish_planned_workout', () => {
    it('delegates to the shared intervals publish service', async () => {
      vi.mocked(publishPlannedWorkoutToIntervals).mockResolvedValue({
        success: true,
        action: 'updated',
        message: 'Workout updated on Intervals.icu.',
        workout: { id: 'pw-pub', syncStatus: 'SYNCED' }
      })

      const result = await tools.publish_planned_workout.execute(
        { workout_id: 'pw-pub' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(publishPlannedWorkoutToIntervals).toHaveBeenCalledWith(userId, 'pw-pub')
      expect(result).toEqual(
        expect.objectContaining({
          success: true,
          action: 'updated',
          sync_status: 'SYNCED'
        })
      )
    })

    it('returns structured failure details from the publish service', async () => {
      vi.mocked(publishPlannedWorkoutToIntervals).mockResolvedValue({
        success: false,
        code: 'sync_conflict',
        error: 'This workout has a sync conflict. Resolve the conflict before publishing.'
      })

      const result = await tools.publish_planned_workout.execute(
        { workout_id: 'pw-conflict' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual(
        expect.objectContaining({
          success: false,
          code: 'sync_conflict'
        })
      )
    })
  })

  describe('reschedule_planned_workout', () => {
    it('reschedules by workout_id', async () => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValueOnce({
        id: 'pw-r1',
        title: 'Tempo Ride',
        date: new Date('2026-02-20T00:00:00Z'),
        startTime: '08:00',
        syncStatus: 'SYNCED'
      } as any)
      vi.mocked(updatePlannedWorkoutForUser).mockResolvedValueOnce({
        workout: { id: 'pw-r1', date: new Date('2026-02-21T00:00:00Z'), startTime: '09:30' },
        syncStatus: 'pending'
      } as any)

      const result = await tools.reschedule_planned_workout.execute(
        {
          workout_id: 'pw-r1',
          new_date: '2026-02-21',
          new_time_of_day: '09:30'
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(updatePlannedWorkoutForUser).toHaveBeenCalledWith(
        userId,
        'pw-r1',
        {
          date: new Date('2026-02-21T00:00:00Z'),
          startTime: '09:30',
          sourceDate: '2026-02-20',
          sourceStartTime: '08:00'
        },
        { publishLocal: false, returnPendingOnSyncError: true }
      )
      expect(result).toEqual(
        expect.objectContaining({
          success: true,
          workout_id: 'pw-r1',
          previous_date: '2026-02-20',
          new_date: '2026-02-21',
          status: 'QUEUED_FOR_SYNC'
        })
      )
    })

    it('looks only at the asked day, whatever the timezone', async () => {
      vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([])
      const day = new Date('2026-02-20T00:00:00Z')
      for (const zone of ['America/Los_Angeles', 'Pacific/Auckland']) {
        const zoned = planningTools(userId, zone, { aiRequireToolApproval: false } as any)
        await zoned.reschedule_planned_workout.execute!(
          { current_date: '2026-02-20', new_date: '2026-02-21' },
          { toolCallId: '1', messages: [], context: {} }
        )
        expect(plannedWorkoutRepository.list).toHaveBeenLastCalledWith(
          userId,
          expect.objectContaining({ startDate: day, endDate: day })
        )
        await zoned.get_planned_workouts.execute!(
          { start_date: '2026-02-20', end_date: '2026-02-20', limit: 20 },
          { toolCallId: '1', messages: [], context: {} }
        )
        expect(plannedWorkoutRepository.list).toHaveBeenLastCalledWith(
          userId,
          expect.objectContaining({ startDate: day, endDate: day })
        )
      }
    })

    it('does not take a word of the description for the title', async () => {
      vi.mocked(plannedWorkoutRepository.list).mockResolvedValueOnce([
        {
          id: 'pw-a',
          date: new Date('2026-02-20T00:00:00Z'),
          title: 'Recovery',
          description: 'No tempo today'
        }
      ] as any)

      const result = await tools.reschedule_planned_workout.execute!(
        { current_date: '2026-02-20', title_contains: 'Tempo', new_date: '2026-02-21' } as any,
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({
        success: false,
        error: expect.stringContaining('No matching planned workout')
      })
    })

    it('returns matches when lookup is ambiguous', async () => {
      vi.mocked(plannedWorkoutRepository.list).mockResolvedValueOnce([
        {
          id: 'pw-a',
          date: new Date('2026-02-20T00:00:00Z'),
          startTime: '08:00',
          title: 'Endurance Ride'
        },
        {
          id: 'pw-b',
          date: new Date('2026-02-20T00:00:00Z'),
          startTime: '10:00',
          title: 'Endurance Ride'
        }
      ] as any)

      const result = await tools.reschedule_planned_workout.execute(
        {
          current_date: '2026-02-20',
          title_contains: 'endurance',
          new_date: '2026-02-21'
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual(
        expect.objectContaining({
          success: false,
          error: 'Multiple planned workouts matched. Please provide workout_id.',
          matches: expect.arrayContaining([
            expect.objectContaining({ workout_id: 'pw-a' }),
            expect.objectContaining({ workout_id: 'pw-b' })
          ])
        })
      )
      expect(plannedWorkoutRepository.update).not.toHaveBeenCalled()
    })
  })

  describe('delete_workout', () => {
    it('recalculates training load after deleting a completed workout', async () => {
      const date = new Date('2026-02-19T08:00:00Z')
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValueOnce(null)
      vi.mocked(workoutRepository.getById).mockResolvedValueOnce({
        id: 'w-del',
        date,
        isDuplicate: false
      } as any)

      const result = await tools.delete_workout.execute(
        { workout_id: 'w-del' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({ success: true, message: 'Completed workout deleted.' })
      expect(recalculateStressAfterDate).toHaveBeenCalledWith(userId, date)
    })

    it('refreshes the day of the plan that is open again', async () => {
      const date = new Date('2026-02-19T23:30:00Z')
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValueOnce(null)
      vi.mocked(workoutRepository.getById).mockResolvedValueOnce({ id: 'w-del', date } as any)
      vi.mocked(workoutRepository.delete).mockResolvedValueOnce({ plannedWorkoutId: 'pw-1' } as any)

      await tools.delete_workout.execute(
        { workout_id: 'w-del' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(refreshReopenedPlanDay).toHaveBeenCalledWith(userId, 'pw-1', date, expect.any(String))
    })
  })

  describe('delete_planned_workout', () => {
    it('regenerates fueling plan after deleting a planned workout', async () => {
      const workoutDate = new Date('2026-02-19T00:00:00Z')
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValueOnce({
        id: 'pw-del',
        date: workoutDate
      } as any)
      vi.mocked(plannedWorkoutRepository.delete).mockResolvedValueOnce({ id: 'pw-del' } as any)

      const result = await tools.delete_planned_workout.execute(
        { workout_id: 'pw-del' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(plannedWorkoutRepository.getById).toHaveBeenCalledWith('pw-del', userId, {
        include: { publishTargets: expect.anything() }
      })
      expect(plannedWorkoutRepository.delete).toHaveBeenCalledWith('pw-del', userId)
      expect(refreshStoredFuelingPlans).toHaveBeenCalledWith(
        userId,
        [workoutDate],
        expect.any(String),
        { includePast: true, createMissing: true }
      )
      expect(result).toEqual({
        success: true,
        message: 'Planned workout deleted.'
      })
    })
  })

  describe('modify_training_plan_structure', () => {
    it('executes without throwing and calls planService.replanStructure with the reordered blocks', async () => {
      vi.mocked(trainingPlanRepository.getById).mockResolvedValue({
        id: 'plan-1',
        blocks: [
          {
            id: 'block-1',
            name: 'Base',
            type: 'BASE',
            primaryFocus: 'AEROBIC',
            durationWeeks: 4,
            order: 1
          },
          {
            id: 'block-2',
            name: 'Build',
            type: 'BUILD',
            primaryFocus: 'THRESHOLD',
            durationWeeks: 3,
            order: 2
          }
        ]
      } as any)
      vi.mocked(planService.replanStructure).mockResolvedValue({ success: true } as any)

      const result = await tools.modify_training_plan_structure.execute(
        {
          plan_id: 'plan-1',
          operations: [
            { type: 'UPDATE', block_id: 'block-1', duration_weeks: 5 },
            { type: 'DELETE', block_id: 'block-2' },
            { type: 'ADD', name: 'Peak', block_type: 'PEAK', duration_weeks: 2 }
          ]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(trainingPlanRepository.getById).toHaveBeenCalledWith('plan-1', userId, {
        include: { blocks: { orderBy: { order: 'asc' } } }
      })
      expect(planService.replanStructure).toHaveBeenCalledTimes(1)
      const [calledUserId, calledPlanId, calledBlocks] = vi.mocked(planService.replanStructure).mock
        .calls[0]!
      expect(calledUserId).toBe(userId)
      expect(calledPlanId).toBe('plan-1')
      expect(calledBlocks).toEqual([
        expect.objectContaining({ id: 'block-1', durationWeeks: 5, order: 1 }),
        expect.objectContaining({ name: 'Peak', type: 'PEAK', durationWeeks: 2, order: 2 })
      ])
      expect(result).toEqual(
        expect.objectContaining({
          success: true,
          message: 'Plan structure modified successfully.',
          proposed_structure: 'Base (5w) -> Peak (2w)'
        })
      )
    })

    it('hands over the blocks it read, and says so when they changed meanwhile', async () => {
      const updatedAt = new Date('2026-02-01T10:00:00Z')
      vi.mocked(trainingPlanRepository.getById).mockResolvedValue({
        id: 'plan-1',
        blocks: [{ id: 'a', name: 'Base', durationWeeks: 4, order: 1, updatedAt }]
      } as any)
      vi.mocked(planService.replanStructure).mockRejectedValueOnce(
        Object.assign(new Error('Reload the page'), { statusCode: 409 })
      )

      const result = await tools.modify_training_plan_structure.execute!(
        { plan_id: 'plan-1', operations: [{ type: 'UPDATE', block_id: 'a', name: 'New' }] },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(vi.mocked(planService.replanStructure).mock.lastCall![3]).toEqual([
        { id: 'a', updatedAt }
      ])
      expect(result).toMatchObject({
        success: false,
        error: expect.stringContaining('Read the plan again')
      })
    })

    it('does not ask for another try when the plan has ended', async () => {
      vi.mocked(trainingPlanRepository.getById).mockResolvedValue({
        id: 'plan-1',
        status: 'ABANDONED',
        blocks: [{ id: 'a', name: 'Base', durationWeeks: 4, order: 1, updatedAt: new Date() }]
      } as any)
      vi.mocked(planService.replanStructure).mockRejectedValueOnce(
        Object.assign(new Error('This plan has ended'), { statusCode: 409 })
      )

      const result = await tools.modify_training_plan_structure.execute!(
        { plan_id: 'plan-1', operations: [{ type: 'UPDATE', block_id: 'a', name: 'New' }] },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({ success: false, error: 'This plan has ended' })
    })

    it.each(['UPDATE', 'DELETE'] as const)(
      'refuses to %s a block that is no longer in the plan',
      async (type) => {
        vi.mocked(planService.replanStructure).mockClear()
        vi.mocked(trainingPlanRepository.getById).mockResolvedValue({
          id: 'plan-1',
          blocks: [{ id: 'a', name: 'Base', durationWeeks: 4, order: 1, updatedAt: new Date() }]
        } as any)

        const result = await tools.modify_training_plan_structure.execute!(
          { plan_id: 'plan-1', operations: [{ type, block_id: 'gone', duration_weeks: 2 }] },
          { toolCallId: '1', messages: [], context: {} }
        )

        expect(result).toMatchObject({ success: false, error: expect.stringContaining('gone') })
        expect(planService.replanStructure).not.toHaveBeenCalled()
      }
    )

    it.each([
      ['an unknown block', { type: 'DELETE', block_id: 'x' }, '"x"'],
      ['a missing block_id', { type: 'UPDATE', name: 'New' }, 'needs a block_id'],
      ['a move', { type: 'UPDATE', block_id: 'b', order: 1 }, 'moves a block'],
      ['an update without a change', { type: 'UPDATE', block_id: 'b' }, 'nothing to change'],
      ['a position before the first', { type: 'ADD', name: 'Prep', order: 0 }, 'invalid order']
    ])('changes nothing when one operation has %s (CW-1437)', async (_name, invalid, reason) => {
      vi.mocked(trainingPlanRepository.getById).mockResolvedValue({
        id: 'plan-1',
        blocks: [
          { id: 'a', name: 'Base', durationWeeks: 4, order: 1 },
          { id: 'b', name: 'Build', durationWeeks: 4, order: 2 }
        ]
      } as any)

      const result = await tools.modify_training_plan_structure.execute!(
        {
          plan_id: 'plan-1',
          operations: [{ type: 'UPDATE', block_id: 'b', duration_weeks: 1, order: 2 }, invalid]
        } as any,
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({ success: false, error: expect.stringContaining(reason) })
      expect(result).toMatchObject({ error: expect.stringContaining('Operation 2') })
      expect(planService.replanStructure).not.toHaveBeenCalled()
    })

    it('returns an error when the plan is not found', async () => {
      vi.mocked(trainingPlanRepository.getById).mockResolvedValue(null as any)

      const result = await tools.modify_training_plan_structure.execute(
        { plan_id: 'missing-plan', operations: [] },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({ success: false, error: 'Plan not found' })
      expect(planService.replanStructure).not.toHaveBeenCalled()
    })

    it('returns a structured failure when planService.replanStructure rejects', async () => {
      vi.mocked(trainingPlanRepository.getById).mockResolvedValue({
        id: 'plan-2',
        blocks: []
      } as any)
      vi.mocked(planService.replanStructure).mockRejectedValue(new Error('Plan not found'))

      const result = await tools.modify_training_plan_structure.execute(
        {
          plan_id: 'plan-2',
          operations: [{ type: 'ADD', name: 'Base', block_type: 'BASE', duration_weeks: 4 }]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({ success: false, error: 'Plan not found' })
    })
  })
})

describe('planned workout duration bounds', () => {
  it.each(['create_planned_workout', 'update_planned_workout'] as const)(
    '%s rejects impossible durations',
    (name) => {
      const tool = planningTools('user-1', 'UTC', {} as any)[name] as any
      const schema = tool.inputSchema
      const field = (schema.shape ?? schema.innerType().shape).duration_minutes

      for (const value of [0, -30, 1441, 45.5]) expect(field.safeParse(value).success).toBe(false)
      expect(field.safeParse(90).success).toBe(true)
    }
  )
})

/** As the repository does: a picked start time is added as the workout is saved. */
const createRecord = async (data: any, resolve?: (tx: any) => Promise<object>) =>
  ({ id: 'new', structureRevision: 0, ...data, ...(await resolve?.(prisma)) }) as any

describe('create_planned_workout start time', () => {
  it.each([
    ['the default', undefined, '06:00'],
    ['the time from the chat', '17:30', '17:30']
  ])('uses %s', async (_name, time_of_day, startTime) => {
    vi.mocked(plannedWorkoutRepository.create).mockReset().mockImplementation(createRecord)

    const tool = planningTools('user-1', 'UTC', {} as any).create_planned_workout as any
    await tool.execute(
      {
        date: '2027-01-04',
        time_of_day,
        title: 'Ride',
        type: 'Ride',
        duration_minutes: 60,
        generate_structure: false
      },
      { toolCallId: '1', messages: [] }
    )

    expect(await vi.mocked(plannedWorkoutRepository.create).mock.results[0]!.value).toMatchObject({
      startTime
    })
  })
})

describe('changes from the chat (CW-1411)', () => {
  const userId = 'user-1'
  const call = { toolCallId: '1', messages: [] }
  const tools = planningTools(userId, 'UTC', { aiRequireToolApproval: true } as any) as any
  const day = (date: string) => new Date(`${date}T00:00:00Z`)
  const steps = [
    { type: 'Warmup', durationSeconds: 600, power: { value: 55, units: '%' } },
    {
      type: 'Active',
      reps: 5,
      steps: [
        { type: 'Active', durationSeconds: 180, power: { value: 110, units: '%' } },
        { type: 'Rest', durationSeconds: 180, power: { value: 50, units: '%' } }
      ]
    }
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(false)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(null as any)
    vi.mocked(plannedWorkoutRepository.getById).mockReset()
    vi.mocked(plannedWorkoutRepository.create).mockReset()
    vi.mocked(plannedWorkoutRepository.create).mockImplementation(createRecord)
    vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
      synced: false,
      sync_status: 'LOCAL_ONLY'
    })
  })

  describe('create_planned_workout', () => {
    const args = {
      date: '2027-01-04',
      title: 'VO2',
      type: 'Ride',
      duration_minutes: 60,
      generate_structure: true
    }

    it('says that a saved session has no steps when the allowance ran out meanwhile', async () => {
      vi.mocked(enqueuePlannedWorkoutStructureGeneration).mockRejectedValueOnce(
        Object.assign(new Error('Quota exceeded'), { quotaExceeded: true })
      )

      const result = await tools.create_planned_workout.execute(args, call)

      expect(result).toMatchObject({
        success: true,
        structure_generation: 'skipped',
        structure_generation_skipped_reason: 'quota_exceeded',
        message: expect.stringContaining('without steps')
      })
      expect(result.retry_tool).toBeUndefined()
      expect(autoUploadPlannedWorkoutToIntervalsIfEnabled).toHaveBeenCalled()
    })

    it('reports the saved workout when automatic upload fails', async () => {
      vi.mocked(autoUploadPlannedWorkoutToIntervalsIfEnabled).mockRejectedValueOnce(
        new Error('offline')
      )
      const result = await tools.create_planned_workout.execute(
        { ...args, generate_structure: false },
        call
      )
      expect(result).toMatchObject({
        success: true,
        status: 'PENDING',
        intervals_synced: false,
        message: expect.stringMatching(/pending/i)
      })
    })
    it('saves the named steps in the same call and refreshes the fueling targets', async () => {
      const result = await tools.create_planned_workout.execute(
        { ...args, structured_workout: { steps } },
        call
      )

      const created: any = await vi.mocked(plannedWorkoutRepository.create).mock.results[0]!.value
      expect(created.structuredWorkout.steps[1]).toMatchObject({
        reps: 5,
        steps: [{ durationSeconds: 180 }, { durationSeconds: 180 }]
      })
      expect(result).toMatchObject({ date: '2027-01-04', start_time: created.startTime })
      expect(created.startTime).toMatch(/^\d{2}:\d{2}$/)
      expect(created.durationSec).toBe(2400)
      expect(created.tss).toBeGreaterThan(0)
      expect(result).toMatchObject({
        success: true,
        structure_generation: 'exists',
        structured_workout: { steps: expect.any(Array) },
        duration_minutes: 40
      })
      expect(refreshStoredFuelingPlans).toHaveBeenCalledWith(
        userId,
        [day('2027-01-04')],
        expect.any(String),
        { includePast: true, createMissing: true }
      )
    })

    it('measures the steps against the threshold of the sport (CW-1423)', async () => {
      vi.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce({ ftp: 200 } as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({ ftp: 300 } as any)

      const structured_workout = {
        steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 200, units: 'w' } }]
      }
      const result = await tools.create_planned_workout.execute(
        { ...args, structured_workout },
        call
      )

      expect(result.tss).toBe(44)
    })

    it('creates nothing when the steps cannot be saved', async () => {
      const result = await tools.create_planned_workout.execute(
        { ...args, structured_workout: { exercises: [{ name: '5x3 min' }] } },
        call
      )

      expect(result.success).toBe(false)
      expect(plannedWorkoutRepository.create).not.toHaveBeenCalled()
    })

    it('says that a workout approved before steps could be named has none', async () => {
      const run = (extra: object) =>
        tools.create_planned_workout.execute({ ...args, generate_structure: false, ...extra }, call)

      expect((await run({})).message).toContain('without steps')
      expect((await run({ type: 'Rest' })).message).toBe('Planned workout created.')
    })

    it('does not claim named steps when the structure holds only a description', async () => {
      const result = await tools.create_planned_workout.execute(
        { ...args, generate_structure: false, structured_workout: { description: 'Easy' } },
        call
      )

      expect(result.structure_generation).not.toBe('exists')
      expect(result.message).toContain('without steps')
    })

    it('starts in a free slot of the day', async () => {
      vi.mocked(prisma.trainingAvailability.findFirst).mockResolvedValue({
        dayOfWeek: 1,
        slots: [{ startTime: '17:00', duration: 180 }]
      } as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        { date: day('2027-01-04'), startTime: '17:00', durationSec: 3600 }
      ] as any)

      await tools.create_planned_workout.execute({ ...args, generate_structure: false }, call)

      const saved = await vi.mocked(plannedWorkoutRepository.create).mock.results[0]!.value
      expect(saved.startTime).toBe('18:00')
      vi.mocked(prisma.trainingAvailability.findFirst).mockResolvedValue(null)
    })
  })

  describe('edits of steps that were read earlier', () => {
    const workout = {
      id: 'pw-1',
      date: day('2027-01-04'),
      type: 'Ride',
      durationSec: 1800,
      syncStatus: 'LOCAL_ONLY',
      structureRevision: 4,
      structuredWorkout: { steps }
    }
    const operations = [{ op: 'replace', path: 'steps.0.durationSeconds', value: 900 }]

    beforeEach(() => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(workout as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({ workout } as any)
    })

    it.each(['patch_planned_workout_structure', 'set_planned_workout_structure'])(
      '%s takes ownership together with the steps and preserves the published event',
      async (name) => {
        vi.mocked(plannedWorkoutRepository.getById).mockResolvedValueOnce({
          ...workout,
          externalId: 'local-1',
          managedBy: 'COACH_WATTS',
          publishTargets: [{ createdByCoachWatts: true, externalId: '1234' }]
        } as any)
        const result = await tools[name].execute(
          { workout_id: 'pw-1', structure_revision: 4, operations, structured_workout: { steps } },
          call
        )
        expect(result.success).toBe(true)
        expect(plannedWorkoutRepository.getById).toHaveBeenCalledWith(
          'pw-1',
          userId,
          expect.objectContaining({
            select: expect.objectContaining({
              managedBy: true,
              externalId: true,
              publishTargets: expect.anything()
            })
          })
        )
        expect(vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.lastCall![0]).toMatchObject({
          expectedStructureRevision: 4,
          extra: {
            managedBy: 'USER',
            modifiedLocally: true,
            publishTargets: {
              upsert: { create: { externalId: '1234', createdByCoachWatts: true } }
            }
          }
        })
      }
    )
    it('returns the revision with the steps', async () => {
      const result = await tools.get_planned_workout_structure.execute({ workout_id: 'pw-1' }, call)
      expect(result.structure_revision).toBe(4)
    })

    it.each([
      ['patch_planned_workout_structure', { operations }],
      ['set_planned_workout_structure', { structured_workout: { steps } }]
    ])('%s refuses steps that changed and returns the current ones', async (name, args) => {
      const result = await tools[name].execute(
        { workout_id: 'pw-1', structure_revision: 3, ...args },
        call
      )

      expect(result).toMatchObject({
        success: false,
        structure_revision: 4,
        structured_workout: { steps: expect.any(Array) }
      })
      expect(result.error).toContain('changed')
      expect(writeCanonicalPlannedWorkoutStructure).not.toHaveBeenCalled()
    })

    it.each([4, undefined])(
      'saves with revision %s and refreshes the fueling targets',
      async (structure_revision) => {
        const result = await tools.patch_planned_workout_structure.execute(
          { workout_id: 'pw-1', structure_revision, operations },
          call
        )

        expect(result.success).toBe(true)
        expect(writeCanonicalPlannedWorkoutStructure).toHaveBeenCalledWith(
          expect.objectContaining({ expectedStructureRevision: 4 })
        )
        expect(refreshStoredFuelingPlans).toHaveBeenCalledWith(
          userId,
          [workout.date],
          expect.any(String),
          { includePast: true, createMissing: true }
        )
      }
    )

    it.each(['patch_planned_workout_structure', 'set_planned_workout_structure'])(
      'rolls back %s before allowing a retry on a lost revision',
      async (name) => {
        const rollback = vi.fn()
        const transaction = vi.spyOn(prisma, '$transaction').mockImplementationOnce((async (
          run: any
        ) => {
          try {
            return await run(prisma)
          } catch (error) {
            rollback()
            throw error
          }
        }) as any)
        try {
          vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValueOnce({
            stale: true
          } as any)
          const result = await tools[name].execute(
            {
              workout_id: 'pw-1',
              structure_revision: 4,
              operations,
              structured_workout: { steps }
            },
            call
          )
          expect(result).toMatchObject({ structure_changed: true, structure_revision: 4 })
          expect(rollback).toHaveBeenCalledOnce()
          expect(isWriteRefusal(result)).toBe(true)
        } finally {
          transaction.mockRestore()
        }
      }
    )
    it('refuses when the steps change while they are saved', async () => {
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({ stale: true } as any)
      const result = await tools.patch_planned_workout_structure.execute(
        { workout_id: 'pw-1', structure_revision: 4, operations },
        call
      )
      expect(result).toMatchObject({ success: false, structure_changed: true })
    })

    it('requires the revision from the chat, not from MCP clients', () => {
      const input = { workout_id: 'pw-1', operations }
      const mcp = planningTools(userId, 'UTC', {} as any, {} as any) as any
      expect(tools.patch_planned_workout_structure.inputSchema.safeParse(input).success).toBe(false)
      expect(mcp.patch_planned_workout_structure.inputSchema.safeParse(input).success).toBe(true)
    })
  })

  describe('moves', () => {
    beforeEach(() => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-1',
        title: 'Ride',
        date: day('2027-01-06')
      } as any)
      vi.mocked(updatePlannedWorkoutForUser).mockResolvedValue({
        workout: { id: 'pw-1', date: day('2027-01-08') },
        syncStatus: 'local'
      } as any)
    })

    it.each([
      ['reschedule_planned_workout', { new_date: '2027-01-08' }],
      ['update_planned_workout', { date: '2027-01-08' }]
    ])('%s leaves a workout that was moved in the meantime', async (name, args) => {
      const run = (current_date?: string) =>
        tools[name].execute({ workout_id: 'pw-1', current_date, ...args }, call)

      const refused = await run('2027-01-04')
      expect(refused.success).toBe(false)
      expect(refused.error).toContain('2027-01-06')
      expect(updatePlannedWorkoutForUser).not.toHaveBeenCalled()

      expect((await run('2027-01-06')).success).toBe(true)
      // An approval from before the check
      expect((await run()).success).toBe(true)
    })
  })

  describe('moves approved for another start time (CW-1423)', () => {
    const at = (startTime: string | null) =>
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-1',
        title: 'Ride',
        date: day('2027-01-06'),
        startTime
      } as any)
    const changes = [
      ['reschedule_planned_workout', { new_date: '2027-01-06', new_time_of_day: '09:00' }],
      ['update_planned_workout', { date: '2027-01-08' }],
      ['update_planned_workout', { time_of_day: '09:00' }]
    ] as const
    const run = (name: string, args: object) =>
      tools[name].execute({ workout_id: 'pw-1', current_date: '2027-01-06', ...args }, call)

    beforeEach(() => {
      vi.mocked(updatePlannedWorkoutForUser).mockResolvedValue({
        workout: { id: 'pw-1', date: day('2027-01-06') },
        syncStatus: 'local'
      } as any)
    })

    it.each(changes)('%s %o refuses them', async (name, args) => {
      at('12:00')
      const refused = await run(name, { ...args, current_time_of_day: '08:00' })
      expect(refused).toMatchObject({ success: false, error: expect.stringContaining('at 12:00') })
      expect(refused.error).toContain('start at 08:00')
      expect(refused.error).not.toContain('current_time_of_day')
      expect(await run(name, { ...args, current_time_of_day: '' })).toMatchObject({
        success: false
      })
      at(null)
      expect(await run(name, { ...args, current_time_of_day: '08:00' })).toMatchObject({
        success: false,
        error: expect.stringContaining('without a start time')
      })
      expect(updatePlannedWorkoutForUser).not.toHaveBeenCalled()

      expect((await run(name, { ...args, current_time_of_day: '' })).success).toBe(true)
      at('08:00')
      expect((await run(name, { ...args, current_time_of_day: '8:00' })).success).toBe(true)
      // Checked again together with the save
      expect(vi.mocked(updatePlannedWorkoutForUser).mock.lastCall![2]).toMatchObject({
        sourceDate: '2027-01-06',
        sourceStartTime: '08:00'
      })
    })

    it('refuses a new time for a workout that is on another day now', async () => {
      at('08:00')
      const result = await run('update_planned_workout', {
        time_of_day: '09:00',
        current_date: '2027-01-05'
      })
      expect(result).toMatchObject({ success: false, error: expect.stringContaining('2027-01-06') })
    })

    it('leaves other edits alone', async () => {
      at('12:00')
      const result = await run('update_planned_workout', {
        title: 'Easy ride',
        current_time_of_day: '08:00'
      })
      expect(result.success).toBe(true)
    })

    it('needs the seen schedule from the chat, not from MCP clients', () => {
      const mcp = planningTools(userId, 'UTC', {} as any, {} as any) as any
      const seen = { current_date: '2027-01-06', current_time_of_day: '' }
      for (const [name, args] of changes) {
        const accepts = (set: any, extra = {}) =>
          set[name].inputSchema.safeParse({ workout_id: 'pw-1', ...args, ...extra }).success
        expect(accepts(tools)).toBe(false)
        expect(accepts(tools, { current_date: '2027-01-06' })).toBe(false)
        expect(accepts(tools, seen)).toBe(true)
        expect(accepts(mcp, { current_date: '2027-01-06' })).toBe(true)
      }
      expect(
        tools.update_planned_workout.inputSchema.parse({
          workout_id: 'pw-1',
          date: '2027-01-08',
          duration_minutes: 60,
          current_date: '2027-01-06',
          current_time_of_day: null
        })
      ).toMatchObject({ duration_minutes: 60, current_time_of_day: '' })
      const rename = { workout_id: 'pw-1', title: 'Easy ride' }
      expect(tools.update_planned_workout.inputSchema.safeParse(rename).success).toBe(true)
    })
  })

  it.each([
    [
      'reschedule_planned_workout',
      {
        new_date: '2027-01-08',
        current_date: '2027-01-06',
        current_time_of_day: '',
        duration_minutes: 45
      }
    ],
    ['adjust_planned_workout', { instructions: 'Easier', date: '2027-01-08' }]
  ])('%s names the tool for what it cannot change', (name, args) => {
    const { success, error } = (tools as any)[name].inputSchema.safeParse({
      workout_id: 'pw-1',
      ...args
    })
    expect(success).toBe(false)
    expect(error.issues[0].message).toContain('update_planned_workout')
  })

  describe('moves that overlap with another one', () => {
    const stored = { id: 'pw-1', title: 'Ride', date: day('2027-01-06'), startTime: '07:00' }
    const moves = [
      ['reschedule_planned_workout', { new_date: '2027-01-08' }],
      ['update_planned_workout', { date: '2027-01-08' }]
    ] as const

    beforeEach(() => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(stored as any)
    })

    it.each(moves)('%s has the schedule checked together with the save', async (name, args) => {
      vi.mocked(updatePlannedWorkoutForUser).mockRejectedValueOnce(
        Object.assign(new Error('This workout was rescheduled in the meantime.'), {
          statusCode: 409
        })
      )

      const result = await tools[name].execute(
        { workout_id: 'pw-1', current_date: '2027-01-06', ...args },
        call
      )

      expect(vi.mocked(updatePlannedWorkoutForUser).mock.calls[0]![2]).toMatchObject({
        sourceDate: '2027-01-06',
        sourceStartTime: '07:00'
      })
      expect(isWriteRefusal(result)).toBe(true)
      expect(result).toMatchObject({ success: false, error: expect.stringContaining('meantime') })
    })

    it('does not hide other errors', async () => {
      vi.mocked(updatePlannedWorkoutForUser).mockRejectedValueOnce(new Error('database down'))
      await expect(
        tools.reschedule_planned_workout.execute(
          { workout_id: 'pw-1', current_date: '2027-01-06', new_date: '2027-01-08' },
          call
        )
      ).rejects.toThrow('database down')
    })
  })

  describe('get_current_plan', () => {
    const plan = {
      id: 'plan-1',
      weekStartDate: day('2026-12-28'),
      weekEndDate: day('2027-01-03'),
      createdAt: day('2026-12-27'),
      planJson: { days: [{ day: 'Monday' }] }
    }
    const findPlan = vi.mocked(prisma.weeklyTrainingPlan.findFirst)

    it('asks for a plan that covers today', async () => {
      findPlan.mockReset().mockResolvedValueOnce(plan as any)
      const result = await tools.get_current_plan.execute({}, call)

      expect(result.plan.id).toBe('plan-1')
      const where: any = findPlan.mock.calls[0]![0]!.where
      expect(where.weekStartDate.lte).toEqual(where.weekEndDate.gte)
    })

    it('returns the schedule as the calendar has it, with the reasons of the plan', async () => {
      findPlan.mockReset().mockResolvedValueOnce({
        ...plan,
        totalTSS: 90,
        planJson: {
          days: [{ date: '2026-12-30', title: 'Tempo Run', reasoningText: 'Sharpen' }]
        }
      } as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([
        { id: 'pw-1', date: day('2027-01-01'), title: 'Tempo Run', type: 'Run', tss: 50 },
        { id: 'pw-2', date: day('2027-01-02'), title: 'Note', type: 'Note' }
      ] as any)

      const result = await tools.get_current_plan.execute({}, call)

      expect(result.plan).toMatchObject({
        total_tss: 50,
        workout_count: 1,
        days: [{ workout_id: 'pw-1', date: '2027-01-01', reasoningText: 'Sharpen' }]
      })
      expect(result.plan.days).toHaveLength(1)
    })

    it('lists a skipped session but leaves it out of the totals', async () => {
      findPlan.mockReset().mockResolvedValueOnce(plan as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([
        { id: 'pw-1', date: day('2027-01-01'), type: 'Run', tss: 100, completionStatus: 'SKIPPED' },
        { id: 'pw-2', date: day('2027-01-02'), type: 'Run', tss: 40, completionStatus: 'PENDING' }
      ] as any)

      const result = await tools.get_current_plan.execute({}, call)

      expect(result.plan).toMatchObject({ total_tss: 40, workout_count: 1 })
      expect(result.plan.days[0]).toMatchObject({ completion_status: 'SKIPPED' })
      expect(result.plan.days).toHaveLength(2)
    })

    it('names the training plan and its blocks, also without a weekly plan', async () => {
      findPlan.mockReset().mockResolvedValue(null)
      vi.mocked(trainingPlanRepository.getActive).mockResolvedValueOnce({
        id: 'tp-1',
        blocks: [
          {
            id: 'block-1',
            name: 'Base',
            order: 1,
            startDate: day('2026-12-14'),
            durationWeeks: 4
          }
        ]
      } as any)

      const result = await tools.get_current_plan.execute({}, call)

      expect(result.training_plan).toMatchObject({
        id: 'tp-1',
        blocks: [{ id: 'block-1', duration_weeks: 4 }]
      })
      expect(result.message).toBe('No weekly plan found')
    })

    it('keeps the reason with a session that swapped days with one of the same title', async () => {
      findPlan.mockReset().mockResolvedValueOnce({
        ...plan,
        planJson: {
          days: [
            { date: '2026-12-29', title: 'Ride', reasoningText: 'Recover' },
            { date: '2027-01-02', title: 'Ride', reasoningText: 'Build' }
          ],
          generatedWorkouts: { short: '2026-12-29', long: '2027-01-02' }
        }
      } as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([
        { id: 'long', date: day('2026-12-29'), title: 'Ride' },
        { id: 'short', date: day('2027-01-02'), title: 'Ride' }
      ] as any)

      const result = await tools.get_current_plan.execute({}, call)

      expect(result.plan.days.map((d: any) => [d.workout_id, d.reasoningText])).toEqual([
        ['long', 'Build'],
        ['short', 'Recover']
      ])
    })

    it('reads the week of an active plan without a weekly plan, apart from its target', async () => {
      findPlan.mockReset().mockResolvedValue(null)
      vi.mocked(trainingPlanRepository.getActive).mockResolvedValueOnce({
        id: 'tp-1',
        blocks: [
          {
            id: 'block-1',
            weeks: [
              {
                id: 'tw-1',
                startDate: day('2026-12-28'),
                endDate: day('2027-01-03'),
                tssTarget: 150,
                volumeTargetMinutes: 180
              }
            ]
          }
        ]
      } as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([
        { id: 'pw-1', date: day('2027-01-01'), type: 'Run', tss: 50, durationSec: 3600 },
        { id: 'pw-2', date: day('2027-01-02'), type: 'Run', tss: 50, durationSec: 3600 }
      ] as any)

      const result = await tools.get_current_plan.execute({}, call)

      expect(result.plan).toMatchObject({
        week_id: 'tw-1',
        week_start: '2026-12-28',
        target_tss: 150,
        target_minutes: 180,
        total_tss: 100,
        total_minutes: 120,
        workout_count: 2
      })
    })

    it('does not call an ended plan the current one', async () => {
      findPlan
        .mockReset()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(plan as any)
      const result = await tools.get_current_plan.execute({}, call)

      expect(result).not.toHaveProperty('plan')
      expect(result.message).toContain('ended on 2027-01-03')
      expect(result.last_plan.id).toBe('plan-1')
    })
  })

  it('refuses loads above what the pages accept', () => {
    const accepts = (name: string, input: object) =>
      (tools as any)[name].inputSchema.safeParse(input).success
    const workout = { date: '2027-01-08', title: 'Ride', type: 'Ride', duration_minutes: 60 }

    expect(accepts('create_planned_workout', { ...workout, tss: 5000 })).toBe(true)
    expect(accepts('create_planned_workout', { ...workout, tss: 5001 })).toBe(false)
    expect(accepts('update_planned_workout', { workout_id: 'pw-1', tss: 5001 })).toBe(false)
    expect(accepts('update_training_week', { week_id: 'tw-1', tss_target: 10_001 })).toBe(false)
    expect(
      accepts('update_training_week', { week_id: 'tw-1', volume_target_minutes: 10_081 })
    ).toBe(false)
  })

  describe('the focus of a week', () => {
    const week = {
      id: 'tw-1',
      startDate: day('2027-01-04'),
      endDate: day('2027-01-10'),
      focus: 'BASE',
      focusKey: 'THRESHOLD',
      focusLabel: 'Threshold',
      isRecovery: false,
      block: { plan: { id: 'plan-1', userId } }
    }

    it.each([
      [
        { focus_key: 'RECOVERY' },
        { focusKey: 'RECOVERY', focusLabel: 'Recovery', isRecovery: true }
      ],
      [{ focus_label: 'Tempo' }, { focusKey: 'TEMPO', focusLabel: 'Tempo', isRecovery: false }],
      [
        { focus_key: 'RECOVERY', is_recovery: false },
        { focusKey: 'RECOVERY', focusLabel: 'Recovery', isRecovery: false }
      ],
      [{ tss_target: 100 }, { tssTarget: 100 }],
      // Repeating the focus must not end a recovery week.
      [
        { focus_key: 'THRESHOLD', tss_target: 100 },
        { focusKey: 'THRESHOLD', tssTarget: 100 }
      ]
    ])('saves %j as %j', async (args, saved) => {
      vi.mocked(trainingWeekRepository.getById).mockResolvedValue(week as any)
      vi.mocked(trainingWeekRepository.update).mockResolvedValue(week as any)

      await tools.update_training_week.execute({ week_id: 'tw-1', ...args }, call)

      expect(trainingWeekRepository.update).toHaveBeenCalledWith('tw-1', saved)
    })

    it('is read from the fields a change writes', async () => {
      vi.mocked(buildPlannedWorkoutOperationalContext).mockResolvedValue({} as any)
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-1',
        date: week.startDate,
        trainingWeek: week
      } as any)

      const result = await tools.get_planned_workout_details.execute({ workout_id: 'pw-1' }, call)

      expect(result.training_context.focus).toBe('Threshold')
    })
  })

  it.each(['get_planned_workouts', 'search_planned_workouts'] as const)(
    'pages %s and counts the same date range',
    async (name) => {
      vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([
        { id: 'next', date: day('2027-01-04') }
      ] as any)
      const page = await tools[name].execute!(
        { query: 'ride', start_date: '2027-01-04', limit: 1, offset: 10 } as any,
        call
      )
      expect(page).toMatchObject({ total: 12, has_more: true, workouts: [{ id: 'next' }] })
      expect(plannedWorkoutRepository.list).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ offset: 10, limit: 1 })
      )
      expect(prisma.plannedWorkout.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          userId,
          date: expect.objectContaining({ gte: day('2027-01-04') })
        })
      })
    }
  )
  it('names a skipped workout in the list', async () => {
    vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([
      { id: 'a', date: day('2027-01-04'), completionStatus: 'SKIPPED' },
      { id: 'b', date: day('2027-01-05'), completionStatus: 'PENDING' }
    ] as any)

    const { workouts } = await tools.get_planned_workouts.execute({}, call)

    expect(workouts[0].completion_status).toBe('SKIPPED')
    expect(workouts[1]).not.toHaveProperty('completion_status')
  })
})

describe('steps given in the chat', () => {
  const call = { toolCallId: '1', messages: [] }
  const tools = planningTools('user-1', 'UTC', { aiRequireToolApproval: true } as any) as any
  const strictHeartRate = {
    ftp: 250,
    lthr: 170,
    maxHr: 190,
    thresholdPace: 3.5,
    targetPolicy: {
      primaryMetric: 'heartRate',
      fallbackOrder: ['heartRate', 'power', 'pace', 'rpe'],
      strictPrimary: true,
      allowMixedTargetsPerStep: false
    }
  }
  const args = {
    date: '2027-01-04',
    title: 'Easy run',
    type: 'Run',
    duration_minutes: 60,
    generate_structure: false
  }
  const created = () => vi.mocked(plannedWorkoutRepository.create).mock.lastCall![0] as any

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(false)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(strictHeartRate as any)
    vi.mocked(plannedWorkoutRepository.create).mockImplementation(
      async (data: any) => ({ id: 'new', structureRevision: 0, ...data }) as any
    )
    vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
      synced: false,
      sync_status: 'LOCAL_ONLY'
    })
  })

  it('keeps a named effort instead of adding a heart rate', async () => {
    await tools.create_planned_workout.execute(
      { ...args, structured_workout: { steps: [{ durationSeconds: 3600, rpe: 3 }] } },
      call
    )

    const [step] = created().structuredWorkout.steps
    expect(step).toMatchObject({ rpe: 3, primaryTarget: 'rpe' })
    expect(step.heartRate).toBeUndefined()
  })

  it('keeps the load and the distance that were given', async () => {
    const structured_workout = {
      steps: [{ type: 'Active', distanceMeters: 8000, rpe: 3 }]
    }
    await tools.create_planned_workout.execute(
      { ...args, tss: 40, is_tss_from_user: true, distance_meters: 8047, structured_workout },
      call
    )

    expect(created()).toMatchObject({
      tss: 40,
      distanceMeters: 8047,
      structuredWorkout: { isLoadHandSet: true, steps: [{ distance: 8000 }] }
    })
  })

  it('marks a given load of a session without steps, and keeps route and intensity', async () => {
    await tools.create_planned_workout.execute(
      {
        ...args,
        tss: 0,
        is_tss_from_user: true,
        description: 'Park loop',
        intensity: 'Easy'
      },
      call
    )

    expect(created()).toMatchObject({
      tss: 0,
      description: 'Park loop\n\nEasy',
      rawJson: { coachWattsEnteredLoad: 0 }
    })
  })

  it('takes a load that the model estimated only until the steps give one', async () => {
    const steps = [{ type: 'Active', durationSeconds: 3600, rpe: 3 }]
    await tools.create_planned_workout.execute(
      { ...args, tss: 180, structured_workout: { steps } },
      call
    )
    expect(created().tss).toBeLessThan(100)
    expect(created().structuredWorkout.isLoadHandSet).toBeUndefined()

    await tools.create_planned_workout.execute({ ...args, tss: 180 }, call)
    expect(created().tss).toBe(180)
    expect(created().rawJson).toBeUndefined()
  })

  it('answers an outside client that sends null as the start time it read', async () => {
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
      id: 'pw-1',
      date: new Date('2027-01-04T00:00:00Z'),
      startTime: '08:00'
    } as any)

    const result = await tools.reschedule_planned_workout.execute(
      { workout_id: 'pw-1', new_date: '2027-01-06', current_time_of_day: null },
      call
    )

    expect(result).toMatchObject({ success: false, error: expect.stringContaining('08:00') })
  })

  const edit = async (type: string, structuredWorkout: any, operations: any[]) => {
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
      id: 'pw-1',
      date: new Date('2027-01-04T00:00:00Z'),
      type,
      durationSec: 1800,
      syncStatus: 'LOCAL_ONLY',
      structureRevision: 4,
      structuredWorkout
    } as any)
    vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({ workout: {} } as any)
    await tools.patch_planned_workout_structure.execute(
      { workout_id: 'pw-1', structure_revision: 4, operations },
      call
    )
    return (vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.lastCall![0] as any).structure
  }
  const pace = (speed: number) => ({
    metric: 'pace',
    kind: 'absolute',
    rangeMps: { min: speed, max: speed },
    range: { start: speed, end: speed },
    units: 'm/s'
  })

  it('works out the pace of a changed swim split again', async () => {
    const step = {
      type: 'Active',
      distance: 100,
      reps: 10,
      targetSplit: '1:40/100m',
      pace: pace(1)
    }

    const structure = await edit('Swim', { steps: [step] }, [
      { op: 'replace', path: 'steps.0.targetSplit', value: '2:00/100m' }
    ])

    expect(structure.steps[0].pace.rangeMps.min).toBeCloseTo(100 / 120, 3)
  })

  it('drops the old speed when a pace value changes', async () => {
    const structure = await edit(
      'Run',
      { steps: [{ type: 'Active', distance: 1200, durationSeconds: 400, pace: pace(3) }] },
      [{ op: 'replace', path: 'steps.0.pace.range', value: { start: 4, end: 4 } }]
    )

    expect(structure.steps[0].pace.rangeMps?.min ?? 4).toBe(4)
    expect(structure.steps[0].durationSeconds).toBe(300)
  })

  it('patches the duration under its other name', async () => {
    const structure = await edit(
      'Ride',
      { steps: [{ type: 'Active', duration: 600, durationSeconds: 600, rpe: 3 }] },
      [{ op: 'replace', path: 'steps.0.duration', value: 900 }]
    )

    expect(structure.steps[0].durationSeconds).toBe(900)
    expect(structure.steps[0].duration).toBeUndefined()
  })

  it('removes the exercises with the last strength block', async () => {
    const structure = await edit(
      'WeightTraining',
      {
        blocks: [{ id: 'b1', type: 'single_exercise', title: 'Main', steps: [{ name: 'Squat' }] }],
        exercises: [{ name: 'Squat' }]
      },
      [{ op: 'remove', path: 'blocks.0' }]
    )

    expect(structure.exercises ?? []).toEqual([])
  })

  const hrZones = [
    { min: 100, max: 135 },
    { min: 136, max: 150 }
  ]
  const wideProfile = {
    ...strictHeartRate,
    hrZones,
    targetPolicy: { ...strictHeartRate.targetPolicy, strictPrimary: false },
    targetFormatPolicy: {
      heartRate: { mode: 'zone', preferRange: true },
      power: { mode: 'percentFtp', preferRange: true },
      cadence: { mode: 'none' }
    }
  }

  it('keeps an exact heart rate and cadence, also through another edit and an export', async () => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(wideProfile as any)
    const steps = [
      {
        type: 'Active',
        durationSeconds: 1800,
        heartRate: { value: 145, units: 'bpm' },
        cadence: 90
      }
    ]
    await tools.create_planned_workout.execute({ ...args, structured_workout: { steps } }, call)
    const { structuredWorkout } = created()
    expect(structuredWorkout.steps[0]).toMatchObject({
      heartRate: { value: 145, units: 'bpm' },
      cadence: 90
    })
    expect(structuredWorkout.steps[0].heartRate.range).toBeUndefined()

    const structure = await edit('Run', structuredWorkout, [
      { op: 'add', path: 'steps.0.name', value: 'Steady' }
    ])
    expect(structure.steps[0]).toMatchObject({
      name: 'Steady',
      heartRate: { value: 145, units: 'bpm' },
      cadence: 90
    })
    for (const destination of ['intervals', 'garmin', 'fit'] as const) {
      expect(() =>
        serializeCanonicalForProvider({
          destination,
          title: 'Run',
          description: '',
          type: 'Run',
          structure,
          liveSportSettings: wideProfile
        })
      ).not.toThrow()
    }
  })

  it.each([
    ['power', { value: 200, units: 'w' }, { value: 200, units: 'w' }],
    ['power', { value: 80, units: '%' }, { value: 0.8, units: '%' }],
    ['heartRate', { value: 85, units: 'LTHR' }, { value: 0.85, units: 'LTHR' }]
  ])('does not widen a %s of %j', async (metric, target, saved) => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(wideProfile as any)
    const steps = [{ type: 'Active', durationSeconds: 1800, [metric]: target }]
    await tools.create_planned_workout.execute(
      { ...args, type: 'Ride', structured_workout: { steps } },
      call
    )
    const [step] = created().structuredWorkout.steps
    expect(step[metric]).toMatchObject(saved)
    expect(step[metric].range).toBeUndefined()
  })

  it('applies a format that was asked for together with the steps', async () => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(wideProfile as any)
    const steps = [
      { type: 'Active', durationSeconds: 1800, heartRate: { value: 145, units: 'bpm' } }
    ]
    await tools.create_planned_workout.execute(
      {
        ...args,
        structured_workout: { steps },
        targeting_override: { targetFormatPolicy: { heartRate: { mode: 'zone' } } }
      },
      call
    )
    expect(created().structuredWorkout.steps[0].heartRate.range).toMatchObject({
      start: 136,
      end: 150
    })
  })

  const heartRateStep = {
    type: 'Active',
    durationSeconds: 1800,
    primaryTarget: 'heartRate',
    heartRate: { value: 0.8, units: 'LTHR' }
  }
  const newPace = { op: 'add', path: 'steps.0.pace', value: { value: 3, units: 'm/s' } }
  it.each([
    ['removed', [{ op: 'remove', path: 'steps.0.heartRate' }, newPace]],
    ['left in place', [newPace]]
  ])('takes a pace instead of a heart rate that was %s', async (_case, operations) => {
    const structure = await edit('Run', { steps: [heartRateStep] }, operations)

    expect(structure.steps[0]).toMatchObject({ primaryTarget: 'pace' })
    expect(structure.steps[0].pace.rangeMps ?? structure.steps[0].pace).toMatchObject(
      structure.steps[0].pace.rangeMps ? { min: 3, max: 3 } : { value: 3 }
    )
    expect(structure.steps[0].heartRate).toBeUndefined()
  })

  it('keeps the duration of a strength block that is added', async () => {
    const structure = await edit(
      'WeightTraining',
      {
        blocks: [{ id: 'b1', type: 'single_exercise', title: 'Main', steps: [{ name: 'Squat' }] }],
        exercises: [{ name: 'Squat' }]
      },
      [
        {
          op: 'add',
          path: 'blocks.0',
          value: { type: 'warmup', title: 'Warm-up', durationSec: 300 }
        }
      ]
    )

    expect(structure.blocks[0]).toMatchObject({ type: 'warmup', durationSec: 300, steps: [] })
    expect(structure.blocks[1].id).toBe('b1')
  })

  describe('an approval from before the revision was stored', () => {
    const structuredWorkout = { steps: [{ type: 'Active', durationSeconds: 1800, rpe: 7 }] }
    const run = async (path: string, value: unknown) => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'pw-1',
        type: 'Run',
        durationSec: 1800,
        structureRevision: 4,
        structuredWorkout
      } as any)
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({ workout: {} } as any)
      return tools.patch_planned_workout_structure.execute(
        { workout_id: 'pw-1', operations: [{ op: 'add', path, value }] },
        { ...call, context: { isApproved: true } }
      )
    }

    it('is refused with the current steps when it names a step by its position', async () => {
      const result = await run('steps.0.durationSeconds', 600)
      expect(result).toMatchObject({
        success: false,
        structure_revision: 4,
        error: expect.stringContaining('offer the change again')
      })
      expect(isWriteRefusal(result)).toBe(true)
      expect(writeCanonicalPlannedWorkoutStructure).not.toHaveBeenCalled()
    })

    it('still runs for a text of the whole session', async () => {
      expect(await run('coachInstructions', 'Relax')).toMatchObject({ success: true })
    })
  })

  it('does not end an adjustment of a session without steps', async () => {
    vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(true)
    vi.mocked(prisma.workoutStructureGenerationRun.findFirst).mockResolvedValue({
      mode: 'adjust',
      createdAt: new Date()
    } as any)
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
      id: 'pw-1',
      type: 'Run',
      structureRevision: 0
    } as any)
    const set = () =>
      tools.set_planned_workout_structure.execute(
        { workout_id: 'pw-1', structured_workout: { steps: [{ durationSeconds: 600, rpe: 3 }] } },
        call
      )
    try {
      expect(await set()).toMatchObject({ success: false, structure_job_in_flight: true })
      // One that starts after the first look
      vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(false)
      expect(await set()).toMatchObject({ success: false, structure_job_in_flight: true })
      expect(writeCanonicalPlannedWorkoutStructure).not.toHaveBeenCalled()
    } finally {
      vi.mocked(prisma.workoutStructureGenerationRun.findFirst).mockResolvedValue(null)
    }
  })

  it('shows a steady warm-up as steady', async () => {
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
      id: 'pw-1',
      date: new Date('2027-01-04T00:00:00Z'),
      structuredWorkout: {
        steps: [{ type: 'Warmup', power: { range: { start: 0.5, end: 0.65 }, ramp: false } }]
      }
    } as any)

    const result = await tools.get_planned_workout_structure.execute({ workout_id: 'pw-1' }, call)

    expect(result.structured_workout.steps[0].power.ramp).toBe(false)
  })
})
