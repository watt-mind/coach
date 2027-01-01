import { isConcerningNote } from '../server/utils/checkin-concerns'
import { namesInjury } from '../server/utils/injury-notes'
import { ADJUSTED_SESSION_SAFETY_RULES } from '../server/utils/coach-safety'
import {
  findAdjustedHandSetLoad,
  isTemplateSessionEdited,
  markHandSetLoad
} from '../server/utils/template-load'
import { strengthSessionTss } from '../shared/strength-load'
import { plannedStepReps } from '../shared/planned-step-traversal'
import { fitStepsToDuration } from '../shared/planned-step-scaling'
import { Prisma } from '@prisma/client'
import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis, buildConciseWorkoutSummary } from '../server/utils/gemini'
import { prisma } from '../server/utils/db'
import { formatPromptDistanceUnitRule } from '../server/utils/ai-prompt-format'
import { userReportsQueue } from './queues'
import { calculateAge, getUserLocalDate, getUserTimezone } from '../server/utils/date'
import { sportSettingsRepository } from '../server/utils/repositories/sportSettingsRepository'
import { findShownFtp } from '../server/utils/workout-ftp'
import { withIndoorFtp } from '../shared/indoor-ftp'
import { resolveSportLoadTargeting } from '../server/utils/sport-load-targeting'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { checkQuota, resolveEffectiveTierForUser } from '../server/utils/quotas/engine'
import { hasRetriedRunUsage, releaseRunUsage } from '../server/utils/quotas/run-usage'
import type { TaskAttemptContext } from '../server/utils/task-retry'
import { serializeCanonicalForIntervals } from '../server/utils/canonical-workout-serializer'
import { syncPlannedWorkoutToIntervals } from '../server/utils/intervals-sync'
import { enforceCyclingCadenceVariation, resolveCyclingCadence } from './utils/cadence'
import { formatCurrentPrescription } from './utils/current-prescription'
import {
  resolveWorkoutTargeting,
  type WorkoutTargetingOverride,
  formatCompactTargetingBlock,
  requiresPaceOrRpe,
  STEP_INTENTS,
  applyTargetPolicyToStep,
  applyTargetFormatPolicyToStep,
  applyStepIntentGuard,
  normalizeCooldownRampDirection,
  normalizeWarmupRampDirection,
  buildPlannedWorkoutSettingsSnapshot,
  buildPlannedWorkoutGenerationContext
} from './utils/workout-targeting'
import { takeOverPlannedWorkout } from '../server/utils/planned-workout-service'
import { buildStructurePublishFields } from '../server/utils/planned-workout-structure-sync'
import { refreshStoredFuelingPlans } from '../server/utils/nutrition/refresh-stored-fueling'
import { resolvePreservedPlannedDurationSec } from '../server/utils/planned-workout-manual-structure-edit'
import { writeCanonicalPlannedWorkoutStructure } from '../server/utils/canonical-planned-workout-write'
import {
  failStructureGenerationTaskFromPayload,
  finishStructureGenerationTask,
  startStructureGenerationTask,
  type StructureGenerationTaskResult
} from '../server/utils/structure-generation-run-lifecycle'
import { publishActivityEvent } from '../server/utils/activity-realtime'
import { normalizeSwimStructure } from '../server/utils/swim-structure'
import { normalizeStructuredStrengthWorkout } from '../server/utils/strength-exercise-library'
import { stripUnsupportedVideoUrls } from './utils/strip-unsupported-video-urls'
import {
  applyStrengthLibraryDefaultsToWorkout,
  validateStrengthStructuredWorkout
} from '../server/utils/strength-exercise-matching'
import { resolveStructureGeneratorModeForWorkout } from '../server/utils/structured-workout-generator'
import {
  compileWorkoutPlanDraftToStructure,
  workoutPlanDraftSchema
} from '../server/utils/structured-workout-draft'
import {
  buildCompactZoneDefinitions,
  buildCorrectiveStructureRetryPrompt,
  buildDurationRetryFeedback,
  buildDraftOutputRules,
  buildLegacyStructureInstructions,
  buildLegacyStructureJsonRules,
  buildSportSpecificInstructions,
  buildStructureAiCallOptions,
  isStrengthWorkoutType,
  prescribesRepeatedWork,
  resolveStructureContextProfile
} from './utils/structure-generation-prompt'
import { strengthWorkoutStructureSchema } from './utils/structure-generation-schemas'
import {
  assertRenderableStructure,
  hasValidRepeatBlockRecovery,
  type ThresholdRefs
} from '../server/utils/structured-workout-validation'
import {
  computeStructuredWorkoutMetrics,
  estimateStepDistanceMeters,
  estimateStepDurationSeconds,
  normalizeStructuredWorkoutForPersistence,
  selectStepIntensity,
  settleStepLength,
  collectStrengthExercises,
  computeStrengthExerciseMetrics,
  hasRenderableStructure
} from '../server/utils/structured-workout-persistence'
import {
  STRUCTURE_GENERATION_TASK_MAX_DURATION_MS,
  STRUCTURE_GENERATION_TASK_MAX_DURATION_SEC,
  WORKOUT_STRUCTURE_AI_TIMEOUT_MS
} from '../server/utils/workout-ai-timeouts'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../shared/structured-workout-contract'
import { registerTaskHandler } from '../server/utils/task-registry'

const workoutStepProperties = {
  type: { type: 'string', enum: ['Warmup', 'Active', 'Rest', 'Cooldown'] },
  durationSeconds: { type: 'integer', minimum: 1 },
  distance: { type: 'integer', minimum: 1, description: 'Distance in meters (Swim/Run)' },
  description: { type: 'string', description: 'Pace or stroke description' },
  intent: {
    type: 'string',
    enum: STEP_INTENTS,
    description: 'Language-independent interval intent (e.g. endurance, tempo, threshold, vo2).'
  },
  primaryTarget: {
    type: 'string',
    enum: ['power', 'heartRate', 'pace', 'rpe'],
    description:
      'Primary target cue for this step. Use exactly one primary target to avoid conflicting instructions.'
  },
  power: {
    type: 'object',
    properties: {
      value: { type: 'number', minimum: 0, description: 'Target % of FTP (e.g. 0.95)' },
      units: {
        type: 'string',
        description: 'Target unit. Prefer "%" by default; can also be "w" or zone labels.'
      },
      range: {
        type: 'object',
        properties: {
          start: { type: 'number', minimum: 0 },
          end: { type: 'number', minimum: 0 }
        },
        required: ['start', 'end'],
        description: 'For ramps: start and end % of FTP'
      }
    }
  },
  heartRate: {
    type: 'object',
    properties: {
      value: {
        type: 'number',
        minimum: 0,
        description: 'Target % of LTHR (e.g. 0.85) or absolute bpm if units=bpm.'
      },
      units: {
        type: 'string',
        description: 'Target unit. Use "LTHR" by default; can also be "HR" or "bpm".'
      },
      range: {
        type: 'object',
        properties: {
          start: { type: 'number', minimum: 0 },
          end: { type: 'number', minimum: 0 }
        },
        required: ['start', 'end'],
        description: 'For ramps: start and end % of LTHR'
      }
    }
  },
  pace: {
    type: 'object',
    description: 'Target % of threshold pace (e.g. 0.95 = 95%)',
    properties: {
      value: { type: 'number', minimum: 0 },
      units: {
        type: 'string',
        description: 'Pace target unit. Use "Pace" for percentages, or an absolute unit like "/km".'
      },
      range: {
        type: 'object',
        properties: {
          start: { type: 'number', minimum: 0 },
          end: { type: 'number', minimum: 0 }
        }
      }
    }
  },
  rpe: {
    type: 'number',
    minimum: 1,
    maximum: 10,
    description: 'Step RPE target on a 1-10 scale.'
  },
  cadence: {
    type: 'integer',
    description: 'Target cadence (RPM for Cycling, SPM for Running - single integer)'
  },
  cadenceRange: {
    type: 'object',
    properties: {
      start: { type: 'integer', minimum: 1 },
      end: { type: 'integer', minimum: 1 }
    },
    required: ['start', 'end'],
    description: 'Target cadence range for this step (e.g. 85-95 RPM).'
  },
  name: { type: 'string', description: "e.g. '5min @ 95%'" },
  stroke: {
    type: 'string',
    description: 'For swimming: Free, Back, Breast, Fly, IM, Choice, Kick, Pull'
  },
  equipment: {
    type: 'array',
    items: { type: 'string' },
    description: 'For swimming: Fins, Paddles, Snorkel, Pull Buoy'
  },
  sendoffSeconds: {
    type: 'integer',
    minimum: 1,
    description: 'Swim send-off time in seconds (e.g. leave every 90s).'
  },
  targetSplit: {
    type: 'string',
    description: 'Swim target split (e.g. "1:40/100m").'
  },
  cssPercent: {
    type: 'number',
    minimum: 0,
    description: 'Swim pace relative to CSS (e.g. 1.03 = 103% CSS).'
  },
  restSeconds: {
    type: 'integer',
    minimum: 0,
    description: 'Explicit rest between swim/run reps or sets in seconds.'
  },
  surface: {
    type: 'string',
    enum: ['road', 'track', 'trail', 'treadmill', 'mixed'],
    description: 'Running surface context.'
  },
  terrain: {
    type: 'string',
    enum: ['flat', 'rolling', 'hilly', 'mixed'],
    description: 'Running terrain context.'
  },
  gradePercent: {
    type: 'number',
    description: 'Running grade/incline in percent when relevant.'
  },
  environment: {
    type: 'string',
    enum: ['indoor', 'outdoor'],
    description: 'Environment context for execution constraints.'
  }
}

const workoutStructureSchema = {
  type: 'object',
  properties: {
    description: {
      type: 'string',
      description:
        'Overall workout strategy in complete sentences. NEVER use bullet points or list the steps here.'
    },
    coachInstructions: {
      type: 'string',
      description: 'Personalized advice on technique, execution, and purpose (2-3 sentences).'
    },
    sRPE_target: {
      type: 'number',
      minimum: 1,
      maximum: 10,
      description: 'Optional session RPE target on a 1-10 scale.'
    },
    steps: {
      type: 'array',
      description: 'Linear sequence of workout steps (Ride, Run, Swim)',
      items: {
        type: 'object',
        properties: {
          steps: {
            type: 'array',
            description: 'Nested steps for repeats/loops',
            items: {
              type: 'object',
              properties: workoutStepProperties,
              required: ['type', 'name']
            }
          },
          reps: {
            type: 'integer',
            minimum: 1,
            maximum: 50,
            description:
              'Number of times to repeat these steps (for loops). Note: repeat blocks MUST contain non-zero recovery/rest steps between work steps, over-unders by time excepted.'
          },
          ...workoutStepProperties
        },
        required: ['type', 'name']
      }
    },
    exercises: {
      type: 'array',
      description: 'List of exercises for Strength training',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          sets: { type: 'integer', minimum: 1, maximum: 20 },
          reps: { type: 'string', description: "e.g. '8-12' or 'AMRAP'" },
          weight: { type: 'string', description: "e.g. '70% 1RM' or 'Bodyweight'" },
          duration: {
            type: 'integer',
            minimum: 1,
            description: 'Duration in seconds if time-based'
          },
          rest: { type: 'string', description: "Rest between sets e.g. '90s'" },
          notes: { type: 'string', description: 'Form cues or tempo' },
          intent: {
            type: 'string',
            enum: ['max_strength', 'power', 'muscular_endurance', 'prehab'],
            description: 'Primary intent for endurance-specific strength work.'
          },
          movementPattern: {
            type: 'string',
            enum: ['squat', 'hinge', 'push', 'pull', 'lunge', 'core', 'carry', 'mobility'],
            description: 'Primary movement pattern for exercise classification.'
          },
          rpe: {
            type: 'number',
            minimum: 1,
            maximum: 10,
            description: 'Exercise effort target on a 1-10 scale.'
          }
        },
        required: ['name']
      }
    },
    blocks: {
      type: 'array',
      description: 'Canonical strength workout structure grouped into blocks',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: ['warmup', 'single_exercise', 'cooldown', 'superset', 'circuit']
          },
          title: { type: 'string' },
          notes: { type: 'string' },
          durationSec: { type: 'integer', minimum: 1 },
          steps: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                libraryExerciseId: { type: 'string' },
                videoUrl: { type: 'string' },
                notes: { type: 'string' },
                movementPattern: {
                  type: 'string',
                  enum: ['squat', 'hinge', 'push', 'pull', 'lunge', 'core', 'carry', 'mobility']
                },
                intent: {
                  type: 'string',
                  enum: ['max_strength', 'power', 'muscular_endurance', 'prehab']
                },
                prescriptionMode: {
                  type: 'string',
                  enum: [
                    'reps',
                    'reps_per_side',
                    'duration',
                    'distance_meters',
                    'distance_km',
                    'distance_ft',
                    'distance_yd',
                    'distance_miles'
                  ]
                },
                loadMode: {
                  type: 'string',
                  enum: [
                    'none',
                    'generic',
                    'weight_lb',
                    'weight_kg',
                    'weight_per_side_lb',
                    'weight_per_side_kg'
                  ]
                },
                defaultRest: { type: 'string' },
                showRestColumn: { type: 'boolean' },
                setRows: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      value: { type: 'string' },
                      loadValue: { type: 'string' },
                      restOverride: { type: 'string' }
                    }
                  }
                }
              },
              required: ['name']
            }
          }
        },
        required: ['type', 'title', 'steps']
      }
    }
  },
  required: ['coachInstructions']
}

function parseSingleZoneFromName(stepName: unknown): number | null {
  if (typeof stepName !== 'string' || stepName.trim().length === 0) return null
  const matches = [...stepName.matchAll(/\bZ([1-7])\b/gi)]
  const uniqueZones = [...new Set(matches.map((m) => Number(m[1])))]
  return uniqueZones.length === 1 ? uniqueZones[0]! : null
}

function getFallbackZoneBounds(zone: number): { start: number; end: number } | null {
  const map: Record<number, { start: number; end: number }> = {
    1: { start: 0.5, end: 0.6 },
    2: { start: 0.6, end: 0.75 },
    3: { start: 0.75, end: 0.9 },
    4: { start: 0.9, end: 1.05 },
    5: { start: 1.05, end: 1.2 },
    6: { start: 1.2, end: 1.4 },
    7: { start: 1.4, end: 1.6 }
  }
  return map[zone] || null
}

function getZoneBoundsFromSettings(
  zone: number,
  sportSettings: any,
  ftp: number
): { start: number; end: number } | null {
  if (!sportSettings?.powerZones || !Array.isArray(sportSettings.powerZones) || ftp <= 0) {
    return null
  }
  const zoneDef = sportSettings.powerZones[zone - 1]
  if (!zoneDef) return null
  const min = Number(zoneDef.min)
  const max = Number(zoneDef.max)
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= 0) return null
  const start = Math.max(0, min / ftp)
  const end = Math.max(start, max / ftp)
  return { start, end }
}

function applyZoneHintToCyclingPower(step: any, sportSettings: any, ftp: number) {
  const zone = parseSingleZoneFromName(step?.name)
  if (!zone) return

  const bounds = getZoneBoundsFromSettings(zone, sportSettings, ftp) || getFallbackZoneBounds(zone)
  if (!bounds) return

  const midpoint = Number(((bounds.start + bounds.end) / 2).toFixed(3))
  if (step?.power?.range) {
    step.power.range = {
      start: Number(bounds.start.toFixed(3)),
      end: Number(bounds.end.toFixed(3))
    }
    step.power.units = '%'
    return
  }

  if (!step.power) step.power = {}
  step.power.value = midpoint
  step.power.units = '%'
}

function inferPowerUnits(power: any): '%' | 'w' {
  const values: number[] = []
  if (typeof power?.value === 'number') values.push(power.value)
  if (typeof power?.range?.start === 'number') values.push(power.range.start)
  if (typeof power?.range?.end === 'number') values.push(power.range.end)
  if (values.length === 0) return '%'
  const maxAbs = Math.max(...values.map((v) => Math.abs(v)))
  return maxAbs > 3 ? 'w' : '%'
}

const UNKNOWN_FTP_RULE =
  'FTP is unknown. Give power targets only as percent of threshold (power.units="%") or as RPE, never in watts.'

const UNKNOWN_LTHR_RULE =
  'LTHR is unknown. Give heart rate targets only as percent of LTHR (heartRate.units="LTHR"), never in bpm.'

/** Without an FTP, rewrites power targets as fractions of FTP and drops watt ones. */
function sanitizePowerWithoutFtp(steps: any, readTopLevel: boolean): number {
  let dropped = 0
  for (const step of Array.isArray(steps) ? steps : []) {
    if (!step || typeof step !== 'object') continue
    dropped += sanitizePowerWithoutFtp(step.steps, readTopLevel)

    // Cycling steps sometimes carry the power target at the top level.
    const hasPower = step.power && Object.keys(Object(step.power)).length > 0
    if (readTopLevel && !hasPower && (step.range || step.value)) {
      step.power = step.range ? { range: step.range } : { value: step.value }
      delete step.range
      delete step.value
    }
    if (step.power === undefined) continue

    const source = Array.isArray(step.power)
      ? { range: { start: step.power[0], end: step.power[1] } }
      : typeof step.power === 'object'
        ? step.power
        : { value: step.power }
    const range = source?.range || (source?.start !== undefined ? source : null)
    const values = (range ? [range.start, range.end] : [source?.value]).map(Number)
    const units = String(source?.units || '')
      .trim()
      .toLowerCase()
    const isZone = units.includes('zone') || units.startsWith('z')
    const isRelative = /%|pct|percent|ftp|relative/.test(units)
    const isWatts =
      units === 'w' || units === 'watts' || (!isZone && !isRelative && Math.max(...values) > 3)

    const fractions = values.map((value, index) => {
      if (!isZone) return value > 3 ? value / 100 : value
      const bounds = getFallbackZoneBounds(Math.round(value))
      if (!bounds) return NaN
      if (!range) return (bounds.start + bounds.end) / 2
      return index === 0 ? bounds.start : bounds.end
    })

    if (isWatts || !fractions.every(Number.isFinite)) {
      delete step.power
      if (typeof step.rpe === 'number') step.primaryTarget = 'rpe'
      if (isWatts) dropped += 1
      continue
    }
    step.power = range
      ? { range: { start: fractions[0], end: fractions[1] }, ramp: source.ramp, units: '%' }
      : { value: fractions[0], units: '%' }
  }
  return dropped
}

function getCoverageThreshold(plannedDurationSec: number) {
  if (plannedDurationSec <= 30 * 60) return 0.8
  if (plannedDurationSec <= 60 * 60) return 0.85
  return 0.9
}

function countWorkBlocks(steps: any[]): number {
  let count = 0
  const visit = (nodes: any[]) => {
    for (const step of nodes || []) {
      if (Array.isArray(step?.steps) && step.steps.length > 0) {
        visit(step.steps)
        continue
      }
      if (step?.type === 'Active') count += 1
    }
  }
  visit(steps)
  return count
}

function hasRepeatBlock(steps: any[]): boolean {
  return (steps || []).some(
    (step: any) =>
      (Number(step?.reps) || Number(step?.repeat) || Number(step?.intervals) || 0) > 1 ||
      (Array.isArray(step?.steps) && hasRepeatBlock(step.steps))
  )
}

function getCoverageBounds(workout: any, plannedDurationSec: number) {
  const workoutType = String(workout?.type || '').toLowerCase()
  if (isStrengthWorkoutType(workoutType)) {
    const absoluteToleranceRatio = plannedDurationSec > 0 ? 600 / plannedDurationSec : 0
    return {
      minCoverage: 0.7,
      maxCoverage: Math.min(1.35, 1 + Math.max(0.15, absoluteToleranceRatio))
    }
  }

  if (workoutType.includes('swim')) {
    return { minCoverage: 0.7, maxCoverage: 1.2 }
  }

  return {
    minCoverage: getCoverageThreshold(plannedDurationSec),
    maxCoverage: 1.1
  }
}

function validateStructuredCoverage(params: {
  plannedDurationSec: number
  actualDurationSec: number
  steps: any[]
  workout: any
  refs: ThresholdRefs
  /** An athlete in pain gets an easy session, whatever the title says. */
  isEased?: boolean
}) {
  const { plannedDurationSec, actualDurationSec, steps, workout, refs, isEased } = params

  const repeatRecoveryCheck = hasValidRepeatBlockRecovery(steps, {
    thresholdPace: refs.thresholdPace,
    refs
  })
  if (!repeatRecoveryCheck.valid) {
    return repeatRecoveryCheck
  }

  if (plannedDurationSec <= 0) {
    return { valid: actualDurationSec > 0, reason: actualDurationSec > 0 ? null : 'zero_duration' }
  }

  const coverage = actualDurationSec / plannedDurationSec
  const { minCoverage, maxCoverage } = getCoverageBounds(workout, plannedDurationSec)
  const durationBounds = { plannedDurationSec, actualDurationSec, minCoverage, maxCoverage }
  if (coverage < minCoverage) {
    return {
      valid: false,
      durationBounds,
      reason: `duration coverage too low (${Math.round(coverage * 100)}% < ${Math.round(minCoverage * 100)}%)`
    }
  }
  if (coverage > maxCoverage) {
    return {
      valid: false,
      durationBounds,
      reason: `duration overshoot too high (${Math.round(coverage * 100)}% > ${Math.round(maxCoverage * 100)}%)`
    }
  }

  // Strength sessions have no interval steps, whatever their title says.
  if (!isEased && !isStrengthWorkoutType(workout.type) && prescribesRepeatedWork(workout)) {
    const workBlocks = countWorkBlocks(steps)
    const repeated = hasRepeatBlock(steps)
    if (!repeated && workBlocks < 3) {
      return {
        valid: false,
        reason: 'interval workout is missing enough repeated/main-set work blocks'
      }
    }
  }

  return { valid: true, reason: null }
}

type AdjustStructuredWorkoutPayload = {
  plannedWorkoutId?: string
  workoutTemplateId?: string
  generationRevision?: number
  generationRunId?: string
  adjustments: any
  targetingOverride?: WorkoutTargetingOverride | null
  generatorOverride?: StructuredWorkoutGeneratorMode | null
  quotaCheckedAtEnqueue?: boolean
  /** When the run was requested, so that a retried attempt finds the usage of the earlier one. */
  requestedAt?: string
}

export async function runAdjustStructuredWorkout(
  payload: AdjustStructuredWorkoutPayload,
  context?: TaskAttemptContext & { runId?: string }
) {
  const { plannedWorkoutId, workoutTemplateId, adjustments } = payload
  const entityId = plannedWorkoutId || workoutTemplateId
  const entityType = plannedWorkoutId ? 'PlannedWorkout' : 'WorkoutTemplate'
  if (!entityId) throw new Error('Planned workout ID or workout template ID is required')
  const startedAtMs = Date.now()
  const MAX_DURATION_MS = STRUCTURE_GENERATION_TASK_MAX_DURATION_MS
  const logStage = (stage: string, meta: Record<string, any> = {}) => {
    const elapsedMs = Date.now() - startedAtMs
    logger.log(`[AdjustStructuredWorkout] ${stage}`, {
      entityId,
      entityType,
      elapsedMs,
      remainingMs: Math.max(0, MAX_DURATION_MS - elapsedMs),
      ...meta
    })
  }

  logStage('start', {
    hasFeedback: Boolean(adjustments?.feedback),
    durationMinutes: adjustments?.durationMinutes || null,
    intensity: adjustments?.intensity || null
  })

  const lifecycle = await startStructureGenerationTask(payload, context?.runId)
  if (lifecycle.stale) {
    return { success: false, stale: true, entityId, entityType }
  }

  const finalizeAndReturn = async <T extends StructureGenerationTaskResult>(
    result: T
  ): Promise<T> => {
    await finishStructureGenerationTask(payload, result)
    return result
  }

  try {
    let workout: any
    if (plannedWorkoutId) {
      workout = await prisma.plannedWorkout.findUnique({
        where: { id: plannedWorkoutId },
        include: {
          user: {
            select: {
              id: true,
              ftp: true,
              lthr: true,
              aiPersona: true,
              name: true,
              nickname: true,
              dob: true,
              sex: true,
              maxHr: true,
              isAdmin: true,
              distanceUnits: true,
              featureFlags: true
            }
          },
          trainingWeek: {
            include: {
              block: {
                include: {
                  plan: {
                    include: {
                      goal: true
                    }
                  }
                }
              }
            }
          }
        }
      })
    } else if (workoutTemplateId) {
      workout = await (prisma as any).workoutTemplate.findUnique({
        where: { id: workoutTemplateId },
        include: {
          user: {
            select: {
              id: true,
              ftp: true,
              lthr: true,
              aiPersona: true,
              name: true,
              nickname: true,
              dob: true,
              sex: true,
              maxHr: true,
              isAdmin: true,
              distanceUnits: true,
              featureFlags: true
            }
          }
        }
      })
    }

    if (!workout) throw new Error('Workout not found')
    logStage('loaded-workout', {
      userId: workout.userId,
      type: workout.type,
      hasExistingStructure: Boolean(workout.structuredWorkout),
      durationSec: workout.durationSec
    })

    // The requested changes are written into `workout` below, so what was stored is kept apart.
    const storedSession = structuredClone({
      type: workout.type,
      durationSec: workout.durationSec,
      workIntensity: workout.workIntensity,
      structuredWorkout: workout.structuredWorkout
    })

    const requestedGeneratorMode = resolveStructureGeneratorModeForWorkout(workout.type || '')
    const generatorMode = payload.generatorOverride ?? requestedGeneratorMode
    console.log('[AdjustStructuredWorkout] Generator mode resolved', {
      entityId,
      entityType,
      workoutType: workout.type,
      generatorMode
    })
    logStage('resolved-generator-mode', {
      generatorMode
    })
    logStage('generator-mode-branch', {
      generatorMode,
      implementation: generatorMode === 'draft_json_v1' ? 'compact_draft_v1' : 'legacy_json'
    })

    // A run takes one unit of the allowance, so only its first successful call is counted.
    let countedUsageId: string | null = null
    const discardResult = async () => {
      if (countedUsageId) {
        await releaseRunUsage({
          userId: workout.userId,
          operation: 'adjust_structured_workout',
          usageId: countedUsageId
        })
      }
      return finalizeAndReturn({ success: false, stale: true, entityId, entityType })
    }
    let hasCountedCall = await hasRetriedRunUsage({
      userId: workout.userId,
      entityId: entityId!,
      operation: 'adjust_structured_workout',
      requestedAt: payload.requestedAt,
      attempt: context
    })

    if (!payload.quotaCheckedAtEnqueue && !hasCountedCall) {
      try {
        await checkQuota(workout.userId, 'generate_structured_workout')
      } catch (quotaError: any) {
        if (quotaError.statusCode === 429) {
          logger.warn('Structured workout adjustment quota exceeded', {
            userId: workout.userId,
            entityId
          })
          return finalizeAndReturn({ success: false, reason: 'QUOTA_EXCEEDED' })
        }
        throw quotaError
      }
    }
    logStage('quota-check-passed')

    const effectiveTier =
      entityType === 'PlannedWorkout' ? await resolveEffectiveTierForUser(workout.userId) : null
    if (effectiveTier === 'FREE') {
      const timezone = await getUserTimezone(workout.userId)
      const today = getUserLocalDate(timezone)
      const fourWeeksFromNow = new Date(today)
      fourWeeksFromNow.setUTCDate(today.getUTCDate() + 28)

      if (workout.date > fourWeeksFromNow) {
        logger.log('Skipping structured workout adjustment: Free tier limit (4 weeks)', {
          entityId,
          workoutDate: workout.date,
          limitDate: fourWeeksFromNow
        })
        return finalizeAndReturn({
          success: false,
          reason: 'FREE_TIER_LIMIT',
          message: 'Structured workout adjustment is limited to 4 weeks in advance for free users.'
        })
      }
    }
    logStage('subscription-check-passed', { effectiveTier })

    // Fetch Sport Specific Settings
    const sportSettings = withIndoorFtp(
      await sportSettingsRepository.getForActivityType(workout.userId, workout.type || ''),
      workout.type,
      workout.user.ftp
    )
    const {
      targetPolicy,
      targetFormatPolicy: configuredFormatPolicy,
      loadPreference,
      priorityText
    } = resolveWorkoutTargeting(sportSettings, payload?.targetingOverride || null, workout.type)
    logStage('loaded-sport-settings', {
      hasSettings: Boolean(sportSettings),
      hasHrZones: Boolean((sportSettings?.hrZones as any)?.length),
      hasPowerZones: Boolean((sportSettings?.powerZones as any)?.length),
      hasPaceZones: Boolean((sportSettings?.paceZones as any)?.length),
      loadPreference,
      targetPolicyPrimary: targetPolicy.primaryMetric
    })

    const currentDurationMinutes = Math.round((workout.durationSec || 0) / 60)

    // Apply adjustment metadata in-memory for the AI prompt; persist with the structure write.
    if (adjustments.durationMinutes || adjustments.intensity) {
      workout.durationSec = adjustments.durationMinutes
        ? adjustments.durationMinutes * 60
        : workout.durationSec
      workout.workIntensity = adjustments.intensity
        ? getIntensityScore(adjustments.intensity)
        : workout.workIntensity
    }
    logStage('applied-adjustments', {
      durationSec: workout.durationSec,
      intensity: workout.workIntensity
    })

    const timezone = await getUserTimezone(workout.userId)
    const userAge = calculateAge(workout.user.dob, timezone)
    logStage('resolved-timezone', { timezone, userAge: userAge || null })

    const contextProfile = resolveStructureContextProfile({
      workout,
      preserveExistingStructure: Boolean(workout.structuredWorkout)
    })
    logStage('resolved-context-profile', { contextProfile })

    let recentWorkouts: any[] = []
    if (contextProfile === 'rich') {
      recentWorkouts = await workoutRepository.getForUser(workout.userId, {
        limit: 4,
        orderBy: { date: 'desc' }
      })
    }
    logStage('loaded-recent-workouts', { count: recentWorkouts.length, contextProfile })

    // Resolve Metrics
    // 0 means unknown: never invent an FTP.
    const ftp: number =
      (await findShownFtp(workout.userId, workout, sportSettings?.ftp || workout.user.ftp)) || 0
    const targetFormatPolicy = ftp
      ? configuredFormatPolicy
      : {
          ...configuredFormatPolicy,
          power: { ...configuredFormatPolicy.power, mode: 'percentFtp' as const }
        }
    // 0 means unknown, as for FTP
    const lthr: number = sportSettings?.lthr || workout.user.lthr || 0
    const maxHr: number = sportSettings?.maxHr || workout.user.maxHr || 0
    const thresholdPace = sportSettings?.thresholdPace || 0

    const zoneDefinitions = buildCompactZoneDefinitions({
      workoutType: workout.type || '',
      // Watt zones mean nothing to the model without an FTP.
      sportSettings: ftp ? sportSettings : { ...sportSettings, powerZones: [] },
      primaryMetric: targetPolicy.primaryMetric,
      strictPrimary: targetPolicy.strictPrimary,
      loadPreference,
      ftp,
      lthr,
      workout,
      contextProfile
    })
    const targetingBlock = formatCompactTargetingBlock(
      targetPolicy,
      targetFormatPolicy,
      priorityText
    )
    const steadyTargetStyleRule =
      targetPolicy.defaultTargetStyle === 'value'
        ? 'Prefer single-value targets for steady aerobic/endurance/tempo blocks. Use ranges only when the workout explicitly asks for a range or ramp.'
        : 'Prefer metric ranges for steady aerobic/endurance/tempo blocks.'
    const isStrength = isStrengthWorkoutType(workout.type)
    const sportSpecificInstructions = buildSportSpecificInstructions({
      workoutType: workout.type || '',
      targetFormatPolicy,
      primaryMetric: targetPolicy.primaryMetric,
      steadyTargetStyleRule
    })
    const durationMinutes = Math.round((workout.durationSec || 3600) / 60)
    const feedback =
      adjustments.feedback || 'Please regenerate with the new duration/intensity parameters.'
    const recentWorkoutsSummary =
      contextProfile === 'rich' ? buildConciseWorkoutSummary(recentWorkouts, timezone) : ''
    const hasCurrentSteps = hasRenderableStructure(workout.structuredWorkout)
    const currentPrescription = hasCurrentSteps
      ? `CURRENT PRESCRIPTION (change only what the request needs and keep everything else exactly as written: lengths, repeats, targets and their units, cadence, loads, rests and names; this takes precedence over the sport rules). A request for another effort, duration or sport needs every step that it affects to change, such as easier targets or fewer repeats:
${formatCurrentPrescription(workout.structuredWorkout, workout.type)}`
      : ''
    const sharedAdjustHeader = `ORIGINAL WORKOUT:
- Title: ${workout.title}
- Duration: ${currentDurationMinutes || durationMinutes} minutes${
      currentDurationMinutes && currentDurationMinutes !== durationMinutes
        ? `\n- Requested duration: ${durationMinutes} minutes`
        : ''
    }
- Intensity: ${adjustments.intensity || 'Same as before'}
- Description: ${workout.description || 'No specific description'}

USER FEEDBACK / ADJUSTMENTS:
"${feedback}"

${currentPrescription}

USER PROFILE:
${formatAthleteIdentity(workout.user)}
- Age: ${userAge || 'Unknown'}
- Sex: ${workout.user.sex || 'Unknown'}
${requiresPaceOrRpe(targetPolicy) ? '' : `- FTP: ${ftp ? `${ftp}W` : UNKNOWN_FTP_RULE}`}
- LTHR: ${lthr ? `${lthr} bpm` : UNKNOWN_LTHR_RULE}
- Distance units: ${formatPromptDistanceUnitRule(workout.user.distanceUnits)}

USER ZONES:
${zoneDefinitions}

${targetingBlock}

${recentWorkoutsSummary ? `RECENT WORKOUTS (brief):\n${recentWorkoutsSummary}\n` : ''}${ADJUSTED_SESSION_SAFETY_RULES}`

    const draftPrompt = `Adjust this structured ${workout.type} workout plan using the compact planning format.

${sharedAdjustHeader}

${buildDraftOutputRules({ preserveExistingStructure: hasCurrentSteps })}

INSTRUCTIONS:
- Respect the user's feedback; preserve the workout objective unless explicitly changed.
- Match target duration (${durationMinutes}m).
- coachInstructions: explain what changed and the key execution cue (2-3 sentences).
- Every step needs an intent and valid target.

SPORT RULES:
${sportSpecificInstructions}

OUTPUT JSON matching the compact draft schema.`

    const legacyPrompt = `Adjust this structured ${workout.type} workout based on user feedback.

${sharedAdjustHeader}

${buildLegacyStructureJsonRules(workout.type)}

${buildLegacyStructureInstructions({
  workoutType: workout.type,
  durationMinutes,
  mode: 'adjust',
  preserveExistingStructure: hasCurrentSteps
})}

SPORT RULES:
${sportSpecificInstructions}

OUTPUT JSON matching the schema.`

    // A corrective retry replaces the prompt, and its answer replaces the workout.
    const buildRetryPrompt = (params: Parameters<typeof buildCorrectiveStructureRetryPrompt>[0]) =>
      buildCorrectiveStructureRetryPrompt({
        ...params,
        extraInstructions: [
          params.extraInstructions,
          `USER FEEDBACK / ADJUSTMENTS:\n"${feedback}"`,
          currentPrescription,
          targetingBlock,
          ADJUSTED_SESSION_SAFETY_RULES
        ]
          .filter(Boolean)
          .join('\n\n')
      })

    let promptForAttempt = generatorMode === 'draft_json_v1' ? draftPrompt : legacyPrompt
    logStage('prompt-built', {
      promptChars: promptForAttempt.length,
      generatorMode,
      contextProfile,
      targetDurationMinutes: durationMinutes
    })

    let structure: any
    let lastAiOutputForRetry: any = null
    let totals: { distance: number; duration: number; tss: number } | null = null
    const actualModelUsed = 'flash'
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const aiStartedAt = Date.now()
        const aiOptions = buildStructureAiCallOptions({
          attempt,
          userId: workout.userId,
          operation: 'adjust_structured_workout',
          entityType,
          entityId: entityId!,
          timeoutMs: WORKOUT_STRUCTURE_AI_TIMEOUT_MS,
          // The adjust flow retries with deeper reasoning than the generate flow;
          // preserved from the previous inline options so only attempt 1 changes.
          retryThinkingLevel: 'high'
        })
        const counted: boolean = !hasCountedCall
        const usageTracking = {
          ...aiOptions,
          counted,
          onUsageLogged: (usageId: string) => {
            if (counted) countedUsageId = usageId
          }
        }
        const attemptPrompt =
          !ftp && !requiresPaceOrRpe(targetPolicy) && attempt > 1
            ? `${promptForAttempt}\n\n${UNKNOWN_FTP_RULE}`
            : promptForAttempt
        if (generatorMode === 'draft_json_v1') {
          const draft = await generateStructuredAnalysis(
            attemptPrompt,
            workoutPlanDraftSchema,
            'flash',
            usageTracking
          )
          lastAiOutputForRetry = draft
          console.log('[AdjustStructuredWorkout] Compact draft generated', {
            entityId,
            attempt,
            topLevelSteps: Array.isArray((draft as any)?.steps) ? (draft as any).steps.length : 0,
            hasDescription: Boolean((draft as any)?.description),
            hasCoachInstructions: Boolean((draft as any)?.coachInstructions)
          })
          structure = compileWorkoutPlanDraftToStructure(draft as any, workout.type)
          console.log('[AdjustStructuredWorkout] Compact draft compiled to structure', {
            entityId,
            attempt,
            compiledSteps: Array.isArray(structure?.steps) ? structure.steps.length : 0
          })
        } else {
          structure = (await generateStructuredAnalysis(
            attemptPrompt,
            isStrength ? strengthWorkoutStructureSchema : workoutStructureSchema,
            'flash',
            usageTracking
          )) as any
          lastAiOutputForRetry = structure
        }
        hasCountedCall = true
        const aiDurationMs = Date.now() - aiStartedAt
        logStage('ai-structure-generated', {
          aiDurationMs,
          attempt,
          promptChars: promptForAttempt.length,
          model: 'default',
          hasSteps: Array.isArray(structure?.steps),
          stepsCount: Array.isArray(structure?.steps) ? structure.steps.length : 0,
          exercisesCount: Array.isArray(structure?.exercises) ? structure.exercises.length : 0
        })
      } catch (aiError: any) {
        logStage('ai-generation-failed', {
          error: aiError.message,
          attempt
        })
        if (attempt === 1) {
          promptForAttempt = buildRetryPrompt({
            workout,
            reason: aiError.message,
            previousDraft: lastAiOutputForRetry,
            generatorMode
          })
          continue
        }
        throw aiError
      }

      if (workout.type === 'Swim') {
        normalizeSwimStructure(structure)
      }

      const rawStrengthStructure = isStrength ? JSON.parse(JSON.stringify(structure || {})) : null

      if (isStrength) {
        structure = normalizeStructuredStrengthWorkout(stripUnsupportedVideoUrls(structure))
        const applyStrengthLibraryDefaults =
          (workout.user as any)?.featureFlags?.structuredWorkout?.strength?.applyLibraryDefaults !==
          false

        if (applyStrengthLibraryDefaults) {
          const libraryExercises = await (prisma as any).strengthExerciseLibraryItem.findMany({
            where: { userId: workout.userId },
            orderBy: [{ updatedAt: 'desc' }, { title: 'asc' }]
          })
          const matchResult = await applyStrengthLibraryDefaultsToWorkout({
            structuredWorkout: structure,
            libraryExercises,
            userId: workout.userId,
            entityType,
            entityId: entityId!,
            operation: 'match_strength_exercise_defaults'
          })
          structure = normalizeStructuredStrengthWorkout(matchResult.structuredWorkout)
          logStage('strength-library-defaults-applied', {
            matchedCount: matchResult.matchedCount,
            libraryCount: libraryExercises.length
          })
        }

        const strengthValidation = validateStrengthStructuredWorkout(
          rawStrengthStructure,
          structure
        )
        if (!strengthValidation.valid) {
          if (attempt >= 2) {
            throw new Error(
              `Adjusted structured workout failed strength validation: ${strengthValidation.reason}`
            )
          }

          promptForAttempt = buildRetryPrompt({
            workout,
            reason: strengthValidation.reason ?? 'Strength validation failed',
            previousDraft: lastAiOutputForRetry,
            generatorMode,
            extraInstructions:
              "Return native strength 'blocks' with exercise 'steps' and per-set 'setRows'. Loaded lifts must use real sets/reps/load."
          })
          logStage('strength-validation-retry-requested', {
            attempt,
            reason: strengthValidation.reason
          })
          continue
        }
      }

      const isCyclingRide = workout.type === 'Ride' || workout.type === 'VirtualRide'
      if (!ftp && sanitizePowerWithoutFtp(structure.steps, isCyclingRide) > 0 && attempt === 1) {
        promptForAttempt = buildRetryPrompt({
          workout,
          reason: 'Power targets were given in watts but the athlete FTP is unknown',
          previousDraft: lastAiOutputForRetry,
          generatorMode
        })
        continue
      }

      structure = normalizeStructuredWorkoutForPersistence(structure, {
        refs: {
          ftp,
          lthr,
          maxHr,
          thresholdPace,
          hrZones: Array.isArray(sportSettings?.hrZones) ? sportSettings.hrZones : [],
          powerZones: Array.isArray(sportSettings?.powerZones) ? sportSettings.powerZones : [],
          paceZones: Array.isArray(sportSettings?.paceZones) ? sportSettings.paceZones : []
        },
        targetPolicy,
        targetFormatPolicy,
        workoutType: workout.type || ''
      })

      totals = calculateTotals(structure.steps || [])
      const strengthExercisesForMetrics = collectStrengthExercises(structure)
      const validationStrengthMetrics =
        strengthExercisesForMetrics.length > 0
          ? computeStrengthExerciseMetrics(strengthExercisesForMetrics)
          : { durationSec: 0, tss: 0, workIntensity: null }
      const validationDurationSec = totals.duration + validationStrengthMetrics.durationSec
      const coverageValidation = validateStructuredCoverage({
        isEased: namesInjury(feedback) || isConcerningNote(feedback ?? ''),
        plannedDurationSec: Number(workout.durationSec || 0),
        actualDurationSec: validationDurationSec,
        steps: structure.steps || [],
        refs: metricRefs(),
        workout
      })
      console.log('[AdjustStructuredWorkout] Coverage validation result', {
        entityId,
        attempt,
        generatorMode,
        plannedDurationSec: Number(workout.durationSec || 0),
        actualDurationSec: validationDurationSec,
        valid: coverageValidation.valid,
        reason: coverageValidation.reason
      })
      if (coverageValidation.valid) {
        // Only a duration that was asked for now; the feedback may change the length itself.
        const fitted = adjustments.durationMinutes
          ? fitStepsToDuration(
              structure,
              validationDurationSec,
              Number(workout.durationSec),
              workout.type
            )
          : null
        if (fitted) {
          structure = fitted
          const metrics = computeStructuredWorkoutMetrics(structure, {
            // With the zones: without them, a target given as a zone counts as a guess.
            refs: metricRefs(),
            fallbackOrder: targetPolicy.fallbackOrder as Array<
              'power' | 'heartRate' | 'pace' | 'rpe'
            >,
            workoutType: workout.type || ''
          })
          totals = {
            distance: metrics.distanceMeters,
            duration: metrics.durationSec,
            tss: metrics.tss || totals.tss
          }
        }
        break
      }
      if (attempt >= 2) {
        throw new Error(
          `Adjusted structured workout failed validation: ${coverageValidation.reason}`
        )
      }

      const swimCoverageFeedback =
        workout.type === 'Swim'
          ? 'For swim workouts, account for sendoffSeconds/restSeconds and targetSplit so total pool time matches the planned duration.'
          : undefined
      promptForAttempt = buildRetryPrompt({
        workout,
        reason: coverageValidation.reason ?? 'Coverage validation failed',
        previousDraft: lastAiOutputForRetry,
        generatorMode,
        extraInstructions: [
          'durationBounds' in coverageValidation && coverageValidation.durationBounds
            ? buildDurationRetryFeedback(coverageValidation.durationBounds)
            : null,
          swimCoverageFeedback
        ]
          .filter(Boolean)
          .join('\n')
      })
      logStage('ai-structure-retry-requested', {
        attempt,
        reason: coverageValidation.reason
      })
    }

    function metricRefs() {
      return {
        ftp,
        lthr,
        maxHr,
        thresholdPace,
        hrZones: Array.isArray(sportSettings?.hrZones) ? sportSettings.hrZones : [],
        powerZones: Array.isArray(sportSettings?.powerZones) ? sportSettings.powerZones : [],
        paceZones: Array.isArray(sportSettings?.paceZones) ? sportSettings.paceZones : []
      }
    }

    /** Normalizes the steps, then counts them as saving does, with rests at the wall. */
    function calculateTotals(steps: any[]) {
      const { distance, tss } = normalizeAndCalculate(steps)
      const refs = metricRefs()
      const metrics = computeStructuredWorkoutMetrics(
        { steps },
        {
          refs,
          fallbackOrder: targetPolicy.fallbackOrder as Array<
            'power' | 'heartRate' | 'pace' | 'rpe'
          >,
          workoutType: workout!.type || ''
        }
      )
      return { distance, duration: metrics.durationSec, tss: metrics.tss || tss }
    }

    function normalizeAndCalculate(steps: any[], depth = 0, parentStep: any = null) {
      let distance = 0
      let duration = 0
      let tss = 0

      if (!Array.isArray(steps)) return { distance, duration, tss }

      steps.forEach((step: any, stepIndex: number) => {
        if (!step || typeof step !== 'object' || Array.isArray(step)) {
          logger.warn('Skipping malformed structured workout step during adjustment', {
            workoutId: plannedWorkoutId,
            entityId,
            depth,
            stepIndex,
            stepType: typeof step
          })
          return
        }

        const recoverTarget = (fieldName: string) => {
          if (typeof step[fieldName] === 'string') {
            step[fieldName] = undefined
          }

          const hasOwnTarget = step.range !== undefined || step.value !== undefined
          if (
            !step[fieldName] ||
            (typeof step[fieldName] === 'object' && Object.keys(step[fieldName]).length === 0)
          ) {
            if (step.range) {
              step[fieldName] = { range: step.range }
              delete step.range
            } else if (step.value) {
              step[fieldName] = { value: step.value }
              delete step.value
            } else if (!hasOwnTarget && parentStep?.[fieldName]) {
              step[fieldName] = JSON.parse(JSON.stringify(parentStep[fieldName]))
            }
          }
        }

        const ensureTargetObject = (fieldName: 'power' | 'heartRate' | 'pace') => {
          if (typeof step[fieldName] === 'number' && Number.isFinite(step[fieldName])) {
            step[fieldName] = { value: step[fieldName] }
          }
        }

        if (workout!.type === 'Ride' || workout!.type === 'VirtualRide') {
          recoverTarget('power')
          ensureTargetObject('power')

          const hasNoPower = !step.power || (step.power.value === undefined && !step.power.range)
          if (!ftp && hasNoPower && step.steps?.length > 0) {
            delete step.power
          } else if (!ftp && hasNoPower && typeof step.rpe === 'number') {
            // RPE stays the target; exports need a relative power, on the RPE 10 = 100% scale.
            step.power = { value: Math.min(10, Math.max(1, step.rpe)) / 10, units: '%' }
            if (!step.heartRate || step.primaryTarget !== 'heartRate') step.primaryTarget = 'rpe'
          } else if (hasNoPower) {
            if (step.type === 'Warmup') step.power = { value: 0.5, units: '%' }
            else if (step.type === 'Rest') step.power = { value: 0.45, units: '%' }
            else if (step.type === 'Cooldown') step.power = { value: 0.4, units: '%' }
            else step.power = { value: 0.75, units: '%' }
          } else if (!step.power.units) {
            step.power.units = inferPowerUnits(step.power)
          }
          applyZoneHintToCyclingPower(step, sportSettings, ftp)

          if (!step.cadence) {
            step.cadence = resolveCyclingCadence(step, parentStep, stepIndex)
          }

          step.stroke = undefined
          step.equipment = undefined
        } else if (
          String(workout!.type || '')
            .toLowerCase()
            .includes('run')
        ) {
          recoverTarget('heartRate')
          recoverTarget('pace')
          recoverTarget('power')
          ensureTargetObject('heartRate')
          ensureTargetObject('pace')
          ensureTargetObject('power')
          if (step.heartRate && !step.heartRate.units) step.heartRate.units = 'LTHR'
          if (step.pace && !step.pace.units) step.pace.units = 'Pace'
          if (step.power && !step.power.units) step.power.units = inferPowerUnits(step.power)
          applyTargetPolicyToStep(step, targetPolicy)
          applyTargetFormatPolicyToStep(step, targetFormatPolicy, {
            ftp,
            lthr,
            maxHr,
            thresholdPace,
            hrZones: Array.isArray(sportSettings?.hrZones) ? sportSettings.hrZones : [],
            powerZones: Array.isArray(sportSettings?.powerZones) ? sportSettings.powerZones : [],
            paceZones: Array.isArray(sportSettings?.paceZones) ? sportSettings.paceZones : []
          })
          applyStepIntentGuard(step, {
            ftp,
            lthr,
            maxHr,
            thresholdPace: Number(sportSettings?.thresholdPace || 0)
          })
          if (step.distance) step.distance = Number(step.distance)
        } else {
          if (!isStrengthWorkoutType(workout!.type)) {
            recoverTarget('heartRate')
            recoverTarget('pace')
            recoverTarget('power')
            ensureTargetObject('heartRate')
            ensureTargetObject('pace')
            ensureTargetObject('power')
            if (step.heartRate && !step.heartRate.units) step.heartRate.units = 'LTHR'
            if (step.pace && !step.pace.units) step.pace.units = 'Pace'
            if (step.power && !step.power.units) step.power.units = inferPowerUnits(step.power)
            applyTargetPolicyToStep(step, targetPolicy)
          }
          applyTargetFormatPolicyToStep(step, targetFormatPolicy, {
            ftp,
            lthr,
            maxHr,
            thresholdPace,
            hrZones: Array.isArray(sportSettings?.hrZones) ? sportSettings.hrZones : [],
            powerZones: Array.isArray(sportSettings?.powerZones) ? sportSettings.powerZones : [],
            paceZones: Array.isArray(sportSettings?.paceZones) ? sportSettings.paceZones : []
          })
          applyStepIntentGuard(step, {
            ftp,
            lthr,
            maxHr,
            thresholdPace: Number(sportSettings?.thresholdPace || 0)
          })
        }

        if (step.durationSeconds === undefined && step.duration !== undefined) {
          step.durationSeconds = step.duration
        }
        normalizeWarmupRampDirection(step)
        normalizeCooldownRampDirection(step)

        let stepDistance: number
        let stepDuration: number
        let stepTSS = 0

        if (step.steps && Array.isArray(step.steps) && step.steps.length > 0) {
          const nested = normalizeAndCalculate(step.steps, depth + 1, step)
          stepDistance = nested.distance
          stepDuration = nested.duration
          stepTSS = nested.tss
        } else {
          const stepContext = {
            refs: {
              ftp,
              lthr,
              maxHr,
              thresholdPace: Number(sportSettings?.thresholdPace || 0)
            },
            fallbackOrder: targetPolicy.fallbackOrder as Array<
              'power' | 'heartRate' | 'pace' | 'rpe'
            >,
            workoutType: workout!.type || ''
          }
          settleStepLength(step, stepContext)
          stepDuration = estimateStepDurationSeconds(step, stepContext)
          if (!step.durationSeconds && stepDuration > 0 && !structure.exercises) {
            step.durationSeconds = stepDuration
          }
          stepDistance = estimateStepDistanceMeters(step, stepContext)

          const intensity = selectStepIntensity(
            step,
            {
              ftp,
              lthr,
              maxHr,
              thresholdPace,
              hrZones: Array.isArray(sportSettings?.hrZones) ? sportSettings.hrZones : [],
              powerZones: Array.isArray(sportSettings?.powerZones) ? sportSettings.powerZones : [],
              paceZones: Array.isArray(sportSettings?.paceZones) ? sportSettings.paceZones : []
            },
            targetPolicy.fallbackOrder as Array<'power' | 'heartRate' | 'pace' | 'rpe'>,
            stepContext.workoutType
          )

          if (stepDuration > 0) {
            stepTSS = ((stepDuration * intensity * intensity) / 3600) * 100
          }
        }

        const reps = plannedStepReps(step)
        distance += stepDistance * reps
        duration += stepDuration * reps
        tss += stepTSS * reps
      })

      return { distance, duration, tss }
    }

    const computedTotals = totals || calculateTotals(structure.steps || [])
    if (workout.type === 'Ride' || workout.type === 'VirtualRide') {
      enforceCyclingCadenceVariation(structure)
    }
    const totalDistance = computedTotals.distance
    let totalDuration = computedTotals.duration
    let totalTSS = computedTotals.tss
    const strengthExercises = collectStrengthExercises(structure)
    if (strengthExercises.length > 0) {
      const strengthMetrics = computeStrengthExerciseMetrics(strengthExercises)
      totalDuration += strengthMetrics.durationSec
      totalTSS += strengthMetrics.tss
    }
    logStage('structure-normalized', {
      totalDistance,
      totalDuration,
      totalTSS: Math.round(totalTSS * 100) / 100
    })

    const renderable = hasRenderableStructure(structure)
    if (renderable && totalDuration <= 0) {
      throw new Error('Adjusted structured workout has zero total duration')
    }
    if (renderable && totalTSS <= 0) {
      throw new Error('Adjusted structured workout has zero total TSS')
    }
    if (!renderable) {
      throw new Error('Adjusted structured workout has no renderable steps, exercises, or blocks')
    }

    const settingsSnapshot = buildPlannedWorkoutSettingsSnapshot(
      sportSettings,
      { ftp, lthr, maxHr },
      targetPolicy,
      targetFormatPolicy
    )
    const generationContext = buildPlannedWorkoutGenerationContext({
      operation: 'adjust',
      generatorMode,
      workout,
      targetPolicy,
      targetFormatPolicy,
      loadPreference,
      timezone,
      model: actualModelUsed as any,
      recentWorkoutsCount: recentWorkouts.length,
      goal:
        workout.trainingWeek?.block.plan.goal?.title ||
        workout.trainingWeek?.block.plan.name ||
        'General Fitness',
      phase: workout.trainingWeek?.block.type || 'General',
      focus: workout.trainingWeek?.block.primaryFocus || 'Fitness',
      persona: workout.user.aiPersona || undefined,
      contextProfile,
      adjustments
    })

    const canonicalStructure = adaptStructuredWorkout(structure, {
      source: 'AI_GENERATION',
      zoneProfileSnapshot: createZoneProfileSnapshot(sportSettings)
    })
    if (!canonicalStructure || canonicalStructure.diagnostics?.length) {
      throw new Error('Adjusted workout contains unresolved target units')
    }
    if (entityType === 'PlannedWorkout') {
      // Read again: the load may have been set while the model was working
      const readCurrent = () =>
        prisma.plannedWorkout.findUnique({ where: { id: plannedWorkoutId! } })
      const writeAdjusted = async (current: Awaited<ReturnType<typeof readCurrent>>) => {
        const handSetLoad =
          current && hasRenderableStructure(current.structuredWorkout)
            ? await findAdjustedHandSetLoad(
                { ...current, type: current.type || '' },
                canonicalStructure,
                [workout.userId]
              )
            : null
        return writeCanonicalPlannedWorkoutStructure({
          plannedWorkoutId: plannedWorkoutId!,
          source: 'AI_GENERATION',
          structure: canonicalStructure,
          zoneProfileSnapshot: canonicalStructure.zoneProfileSnapshot,
          expectedGenerationRevision: payload.generationRevision,
          expectedTss: current?.tss,
          syncStatus: workout.syncStatus,
          refs: {
            ...resolveSportLoadTargeting(sportSettings).refs,
            ftp,
            lthr,
            maxHr,
            thresholdPace
          },
          fallbackOrder: targetPolicy.fallbackOrder as Array<
            'power' | 'heartRate' | 'pace' | 'rpe'
          >,
          // Where the steps could not be fitted to the asked duration, theirs counts.
          preservePlannedDuration: resolvePreservedPlannedDurationSec({
            canonical: canonicalStructure,
            existingDurationSec: workout.durationSec,
            refs: { ftp, lthr, maxHr, thresholdPace },
            fallbackOrder: targetPolicy.fallbackOrder as Array<
              'power' | 'heartRate' | 'pace' | 'rpe'
            >,
            workoutType: workout.type
          }),
          extra: {
            ...(adjustments.intensity
              ? { workIntensity: getIntensityScore(adjustments.intensity) }
              : {}),
            ...(handSetLoad !== null ? { tss: handSetLoad } : {}),
            lastGenerationSettingsSnapshot: settingsSnapshot,
            lastGenerationContext: generationContext,
            ...(!(workout as any).createdFromSettingsSnapshot
              ? { createdFromSettingsSnapshot: settingsSnapshot }
              : {})
          }
        })
      }
      let current = await readCurrent()
      let write = await writeAdjusted(current)
      // A new load alone leaves the adjustment wanted: work it out again from that one
      for (let attempt = 1; write.stale && attempt < 3; attempt++) {
        const latest = await readCurrent()
        const isLoadChanged =
          latest?.generationRevision === payload.generationRevision && latest?.tss !== current?.tss
        if (!isLoadChanged) break
        current = latest
        write = await writeAdjusted(current)
      }
      if (write.stale) return discardResult()
      // The adjusted session is the athlete's own. The steps are saved, so a failure here must not
      // report the adjustment as failed.
      await takeOverPlannedWorkout(workout.userId, plannedWorkoutId!).catch((error) =>
        console.error('Failed to mark the adjusted workout as edited:', error)
      )
      const updatedWorkout = await prisma.plannedWorkout.findUnique({
        where: { id: plannedWorkoutId! }
      })
      if (!updatedWorkout) throw new Error('Planned workout disappeared during adjustment')
      await refreshStoredFuelingPlans(
        updatedWorkout.userId,
        [updatedWorkout.date],
        'AdjustStructure'
      )
      await publishActivityEvent(updatedWorkout.userId, {
        scope: 'calendar',
        entityType: 'planned_workout',
        entityId: updatedWorkout.id,
        reason: 'updated'
      })
      logStage('workout-updated', {
        updatedDurationSec: updatedWorkout.durationSec,
        updatedTss: updatedWorkout.tss,
        updatedIntensity: updatedWorkout.workIntensity
      })

      const isLocal =
        updatedWorkout.syncStatus === 'LOCAL_ONLY' ||
        updatedWorkout.externalId.startsWith('ai_gen_') ||
        updatedWorkout.externalId.startsWith('ai-gen-') ||
        updatedWorkout.externalId.startsWith('adhoc-')

      if (!isLocal) {
        const workoutDoc = serializeCanonicalForIntervals({
          title: updatedWorkout.title,
          description: updatedWorkout.description || '',
          type: updatedWorkout.type,
          structure: canonicalStructure,
          zoneProfileSnapshot: canonicalStructure.zoneProfileSnapshot,
          workout: updatedWorkout,
          liveUserFtp: workout.user?.ftp
        })
        const syncResult = await syncPlannedWorkoutToIntervals(
          'UPDATE',
          {
            id: updatedWorkout.id,
            externalId: updatedWorkout.externalId,
            date: updatedWorkout.date,
            startTime: updatedWorkout.startTime,
            title: updatedWorkout.title,
            description: updatedWorkout.description,
            type: updatedWorkout.type,
            durationSec: updatedWorkout.durationSec,
            tss: updatedWorkout.tss,
            managedBy: updatedWorkout.managedBy,
            workout_doc: workoutDoc
          },
          workout.userId
        )
        if (syncResult.synced) {
          const syncedWrite = await prisma.plannedWorkout.updateMany({
            where: {
              id: plannedWorkoutId!,
              structureRevision: updatedWorkout.structureRevision,
              syncConflict: false
            },
            data: {
              ...buildStructurePublishFields(canonicalStructure, syncResult.publishedAt),
              syncStatus: 'SYNCED',
              lastSyncedAt: syncResult.publishedAt ?? new Date(),
              syncError: null
            }
          })
          if (syncedWrite.count > 0) {
            const syncedWorkout = await prisma.plannedWorkout.findUnique({
              where: { id: plannedWorkoutId! }
            })
            if (syncedWorkout) {
              await publishActivityEvent(syncedWorkout.userId, {
                scope: 'calendar',
                entityType: 'planned_workout',
                entityId: syncedWorkout.id,
                reason: 'updated'
              })
            }
          }
        } else {
          await prisma.plannedWorkout.updateMany({
            where: { id: plannedWorkoutId!, structureRevision: updatedWorkout.structureRevision },
            data: {
              syncError:
                syncResult.error || syncResult.message || 'Failed to sync structured intervals'
            }
          })
        }
        logStage('intervals-sync-finished', {
          synced: syncResult.synced,
          syncError: syncResult.error || null
        })
      }
    } else {
      // Read again: the load may have been set while the model was working
      const current = await (prisma as any).workoutTemplate.findUnique({
        where: { id: workoutTemplateId! }
      })
      if (!current || isTemplateSessionEdited(storedSession, current)) return discardResult()
      const handSetLoad = await findAdjustedHandSetLoad(current, canonicalStructure, [
        workout.userId
      ])
      // A strength session is rated by its length, which the athlete just chose.
      const calculatedTss =
        adjustments.durationMinutes && !structure.steps?.length
          ? strengthSessionTss(adjustments.durationMinutes * 60)
          : Math.round(totalTSS)
      const updatedTemplate = await (prisma as any).workoutTemplate
        .update({
          where: { id: workoutTemplateId!, updatedAt: current.updatedAt },
          data: {
            structuredWorkout: markHandSetLoad(canonicalStructure, handSetLoad !== null),
            durationSec: adjustments.durationMinutes
              ? adjustments.durationMinutes * 60
              : totalDuration > 0
                ? totalDuration
                : null,
            tss: handSetLoad ?? (calculatedTss > 0 ? calculatedTss : null),
            workIntensity: adjustments.intensity
              ? getIntensityScore(adjustments.intensity)
              : totalTSS > 0 && totalDuration > 0
                ? parseFloat(Math.sqrt((36 * totalTSS) / totalDuration).toFixed(2))
                : null
          }
        })
        .catch((error: any) => {
          if (error?.code === 'P2025') return null
          throw error
        })
      if (!updatedTemplate) return discardResult()
      logStage('template-updated', {
        updatedDurationSec: updatedTemplate.durationSec,
        updatedTss: updatedTemplate.tss,
        updatedIntensity: updatedTemplate.workIntensity
      })
    }

    logStage('completed')
    return finalizeAndReturn({ success: true, entityId, entityType })
  } catch (error) {
    await failStructureGenerationTaskFromPayload(payload, error)
    throw error
  }
}

registerTaskHandler('adjust-structured-workout', (payload) => runAdjustStructuredWorkout(payload))

export const adjustStructuredWorkoutTask = task({
  id: 'adjust-structured-workout',
  queue: userReportsQueue,
  maxDuration: STRUCTURE_GENERATION_TASK_MAX_DURATION_SEC,
  run: async (payload: AdjustStructuredWorkoutPayload, { ctx }) =>
    runAdjustStructuredWorkout(payload, { runId: ctx.run.id, ctx })
})

function getIntensityScore(intensity: string): number {
  switch (intensity) {
    case 'recovery':
      return 0.3
    case 'easy':
      return 0.5
    case 'moderate':
      return 0.7
    case 'hard':
      return 0.85
    case 'very_hard':
      return 0.95
    default:
      return 0.5
  }
}
