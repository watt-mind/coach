import { isLegacyPaceSpeed, paceToMps } from '../../shared/pace-units'
import { isMaxHeartRateUnit, withPlausibleHeartRateUnit } from '../../shared/heart-rate-units'
import {
  calculateFatigueSensitivity,
  calculateStabilityMetrics,
  MOVING_SPEED
} from './performance-metrics'
import { getStressScore, getStressScoreUnit } from '../../shared/training-load'
import { readWorkoutEnergy } from '../../shared/workout-energy'
import { hasFtpOfItsSport, hasPowerZonesOfItsSport } from '../../shared/workout-support-matrix'
import {
  formatCadenceWithUnit,
  getLapCadenceScale,
  getWorkoutFamily,
  isRunningCadenceFamily,
  toCanonicalCadence
} from '../../shared/cadence'
import { valueRange } from '../../shared/value-range'
import { measuredPower } from '../../shared/power-gaps'
import { averageByTime, sampleCoverageSeconds } from '../../shared/sample-clock'
import {
  calculateZoneSeconds,
  currentZoneTimes,
  hasReadings as hasZoneReadings,
  isValidHeartRate
} from '../../shared/zone-times'
import { WHOLE_NUMBER_OFFSET } from './stream-plausibility'
import { toIntensityFactorFromTarget } from './structured-workout-persistence'
import {
  calculateAerobicDecoupling,
  decouplingWarmupMinutes,
  detectIntervals,
  hasReadings,
  resolveHrWorkThreshold,
  normalizePlannedStepType,
  resolvePlannedStepTypes,
  resolveProviderIntervalTypes,
  PROVIDER_RECOVERY_TOKENS,
  smoothData,
  toInclusiveProviderEndIndex,
  type Interval
} from './interval-detection'
import { parseLegacyLoadPreference, type MetricTarget } from './workout-target-policy'
import {
  parseLoadPreference,
  resolveMetricPriorityOrder,
  type MetricUsability,
  type MetricUsabilitySignals
} from '../../trigger/utils/workout-metric-priority'
import { splitPaceMeters, splitPaceText } from '../../shared/swim-pace'
import { formatPromptPace } from './ai-prompt-format'
import {
  estimateDistanceStepSeconds,
  targetDistanceStepSeconds
} from '../../shared/planned-step-distance'
import {
  listExecutablePlannedSteps,
  plannedStepDurationSeconds
} from '../../shared/planned-step-traversal'
import { expandWallRests } from '../../shared/planned-wall-rests'

type FactConfidence = 'low' | 'medium' | 'high'
type FactSeverity = 'low' | 'moderate' | 'high' | 'unknown'
type AnalysisMode = 'power' | 'pace' | 'rpe' | 'mixed'
type PowerSourceType = 'measured' | 'estimated' | 'unknown'
type DecouplingDirection = 'positive_drift' | 'stable' | 'efficiency_gain'
type LrSourceSemantics = 'true_left_right' | 'human_vs_motor' | 'unknown'
type LrInterpretationMode = 'normal' | 'corrected' | 'disabled'
type ErgSource = 'explicit' | 'inferred' | 'unknown'
type PowerControlMode = 'erg' | 'resistance' | 'free_ride' | 'unknown'
type HrArtifactSeverity = 'none' | 'low' | 'moderate' | 'high'
type PaceConfidence = FactConfidence | 'unknown'
type ExecutionClassification =
  | 'as_prescribed'
  | 'shortened'
  | 'intensity_reduced'
  | 'intensity_inflated'
  | 'unstructured_substitution'
  | 'not_assessable'
type PrimaryArchetype =
  | 'endurance'
  | 'tempo'
  | 'threshold'
  | 'vo2'
  | 'anaerobic'
  | 'sprint'
  | 'race'
  | 'recovery'
  | 'mixed'
  | 'strength'
  | 'unknown'
type ExecutionEnvironment =
  'indoor_erg' | 'indoor_resistance' | 'outdoor_free' | 'treadmill' | 'mixed' | 'unknown'
type PrimaryMetric = 'power' | 'pace' | 'hr' | 'subjective' | 'mixed'
type SessionSteadiness = 'steady' | 'rolling' | 'stochastic' | 'intervalled' | 'unknown'
type PromptDecision = {
  include: boolean
  reason: string
}

type MotionPattern = {
  stopGoLikely: boolean
  zeroSpeedRatio: number | null
  speedCoV: number | null
  speedSurgeRatio: number | null
  rationale: string[]
}

type SignalApplicability = {
  applicable: boolean
  reason: string | null
}

export interface WorkoutAnalysisFacts {
  subjective: {
    rpe: number | null
    sessionRpeLoad: number | null
    subjectiveObjectiveGap: FactSeverity
    musculoskeletalToll: FactSeverity
    impactProfile: 'low' | 'medium' | 'high'
  }
  telemetry: {
    analysisMode: AnalysisMode
    hrUsable: boolean
    hrZeroRatio: number | null
    hrMissingRatio: number | null
    hrArtifactFlag: boolean
    powerSourceType: PowerSourceType
    powerAbsoluteUsable: boolean
    powerRelativeUsable: boolean
    lrBalanceUsable: boolean
  }
  physiology: {
    normalHrLagExpected: boolean
    normalHrLagDetected: boolean
    steadyStateSegmentsAvailable: boolean
    warmupExcludedMinutes: number
    decouplingValid: boolean
    decouplingEffective: number | null
    decouplingDirection: DecouplingDirection | 'unknown'
    decouplingConfidence: FactConfidence
  }
  lrBalance: {
    sourceSemantics: LrSourceSemantics
    inversionSuspected: boolean
    correctedLeftPct: number | null
    correctedRightPct: number | null
    interpretationMode: LrInterpretationMode
    correctionReason: string | null
  }
  erg: {
    detected: boolean
    confidence: FactConfidence
    source: ErgSource
    powerControlMode: PowerControlMode
    reasons: string[]
  }
  debugMeta: {
    factVersion: string
    computedFrom: string[]
    unavailableInputs: string[]
    disabledInterpretations: string[]
    promptDecisions: Record<string, PromptDecision>
  }
}

export interface WorkoutAnalysisFactsV2 {
  guardrails: {
    analysisMode: AnalysisMode
    archetype: {
      primaryArchetype: PrimaryArchetype
      executionEnvironment: ExecutionEnvironment
      primaryMetric: PrimaryMetric
      sessionSteadiness: SessionSteadiness
      confidence: FactConfidence
      rationale: string[]
    }
    telemetry: {
      hrUsable: boolean
      hrArtifactSeverity: HrArtifactSeverity
      hrZeroRatio: number | null
      hrMissingRatio: number | null
      powerSourceType: PowerSourceType
      powerSourceConfidence: FactConfidence
      powerAbsoluteUsable: boolean
      powerRelativeUsable: boolean
      paceUsable: boolean
      gpsConfidence: PaceConfidence
      lrBalanceUsable: boolean
      lrInterpretationMode: LrInterpretationMode
    }
    erg: {
      detected: boolean
      confidence: FactConfidence
      source: ErgSource
      powerControlMode: PowerControlMode
      reasons: string[]
    }
    lrBalance: {
      sourceSemantics: LrSourceSemantics
      inversionSuspected: boolean
      correctedLeftPct: number | null
      correctedRightPct: number | null
      interpretationMode: LrInterpretationMode
      correctionReason: string | null
    }
    suppressions: string[]
  }
  adherence: {
    planLinked: boolean
    adherenceAssessable: boolean
    adherenceReason: string | null
    completionPct: number | null
    durationVsPlanPct: number | null
    workIntervalHitRate: number | null
    /**
     * Whether the hit rate covers enough intervals, all compared on trustworthy telemetry, to
     * overrule a score (CW-1183).
     */
    workIntervalHitRateReliable?: boolean
    /** Whether efforts outside the matched intervals could be the ones counted as missed (CW-1298). */
    intervalAlignmentUncertain?: boolean
    recoveryHitRate: number | null
    cadenceHitRate: number | null
    cadencePrescribed: boolean
    cadenceAssessable: boolean
    targetOvershootPct: number | null
    targetUndershootPct: number | null
    structureMatched: boolean
    executionClassification: ExecutionClassification
  }
  performanceSignals: {
    applicability: {
      lateSessionFade: SignalApplicability
      executionStability: SignalApplicability
      repeatability: SignalApplicability
      cadenceDrift: SignalApplicability
      cadenceStability: SignalApplicability
      pacingDrift: SignalApplicability
    }
    decoupling: {
      interpretable: boolean
      reason: string | null
      effective: number | null
      direction: DecouplingDirection | 'unknown'
      confidence: FactConfidence
    }
    durability: {
      lateSessionFadePct: number | null
      firstVsLastIntervalDeltaPct: number | null
      recoveryTrendScore: number | null
      executionStabilityScore: number | null
      repeatabilityScore: number | null
    }
    zones: {
      dominantPowerZone: string | null
      dominantHrZone: string | null
      timeAboveThresholdPct: number | null
    }
    sportSpecific: {
      cadenceDriftPct: number | null
      cadenceStabilityScore: number | null
      torqueProfile: 'low_cadence_force' | 'high_cadence_spin' | 'neutral' | 'unknown'
      pacingDriftPct: number | null
    }
  }
  confidence: {
    overall: FactConfidence
    guardrails: FactConfidence
    adherence: FactConfidence
    performanceSignals: FactConfidence
    debugMeta: {
      factVersion: string
      computedFrom: string[]
      unavailableInputs: string[]
      suppressedMetrics: string[]
      promptDecisions: Record<string, PromptDecision>
    }
  }
}

interface BuildWorkoutAnalysisFactsOptions {
  workout: any
  sportSettings?: any
  plannedWorkout?: any
  userProfile?: {
    weight?: number | null
    weightUnits?: string | null
    language?: string | null
  } & AthleteThresholds
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function round(value: number | null | undefined, decimals = 1): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

export {
  formatCadenceWithUnit,
  isRunningCadenceFamily,
  resolveCadenceUnit,
  toCanonicalCadence
} from '../../shared/cadence'

/**
 * A gap becomes 0, as in stored streams (`sanitizeIntStreamArray`). Leaving it out would
 * move every later sample away from its time and from the interval it belongs to.
 */
function asNumberArray(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const samples = value.map((entry) => {
    const candidate =
      entry && typeof entry === 'object'
        ? ((entry as any).value ?? (entry as any).y ?? (entry as any).v)
        : entry
    return typeof candidate === 'number' || typeof candidate === 'string'
      ? Number(candidate)
      : Number.NaN
  })
  if (!samples.some(Number.isFinite)) return []
  return samples.map((sample) => (Number.isFinite(sample) ? sample : 0))
}

/** Whether a faster lap is a harder one. On a ride, a slow lap is often a climb. */
export function speedShowsEffort(workoutType: string | null | undefined): boolean {
  return (
    getWorkoutFamily(workoutType) === 'run' ||
    String(workoutType || '')
      .toLowerCase()
      .includes('swim')
  )
}

/** Smoothing window for finding intervals in a power stream. */
export const POWER_SMOOTHING_SAMPLES = 30

function inferImpactProfile(
  family: ReturnType<typeof getWorkoutFamily>
): 'low' | 'medium' | 'high' {
  if (family === 'run') return 'high'
  if (family === 'strength') return 'medium'
  if (family === 'ride' || family === 'nonimpact_cardio') return 'low'
  return 'medium'
}

/**
 * Strava sets `device_watts: false` on rides whose watts it *estimated* from speed,
 * gradient and rider weight rather than read off a power meter. Those numbers can be
 * 10-30% off, so they must not earn absolute-power benchmarking rights.
 *
 * Returns `true` (real power meter), `false` (Strava-estimated) or `null` when the flag
 * is absent — `null` deliberately preserves today's behaviour for Intervals.icu rows,
 * FIT uploads and older Strava rows that predate the field.
 *
 * The lap-level fallback mirrors what `scripts/debug-workout-load.ts` already reads:
 * some activity payloads carry the flag only on the laps.
 */
function inferStravaDeviceWatts(workout: any): boolean | null {
  const raw = workout?.rawJson as any
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.device_watts === 'boolean') return raw.device_watts
  const lapDeviceWatts = Array.isArray(raw.laps) ? raw.laps[0]?.device_watts : undefined
  if (typeof lapDeviceWatts === 'boolean') return lapDeviceWatts
  return null
}

function inferPowerSourceType(
  workout: any,
  family: ReturnType<typeof getWorkoutFamily>
): PowerSourceType {
  const hasPower =
    Boolean(workout?.averageWatts) ||
    Boolean(workout?.normalizedPower) ||
    asNumberArray(workout?.streams?.watts).length > 0 ||
    asNumberArray(workout?.streams?.powerZoneTimes).some((value) => value > 0)
  if (!hasPower) return 'unknown'
  if (
    family === 'run' ||
    String(workout?.type || '')
      .toLowerCase()
      .includes('ski')
  )
    return 'estimated'
  if (family === 'ride') {
    // Only an explicit `false` downgrades the ride; absent/undefined stays 'measured'.
    return inferStravaDeviceWatts(workout) === false ? 'estimated' : 'measured'
  }
  return 'unknown'
}

/**
 * Physiological plausibility bounds and thresholds for heart-rate telemetry (CW-395).
 *
 * These are deliberately wide. A false "HR unusable" removes decoupling, HR zone times,
 * EF and durability from the analysis for an athlete whose data was fine, which is worse
 * than the over-trusting behaviour they replace — so every bound sits outside anything a
 * human cardiovascular system produces, and only sustained corruption degrades usability.
 */
/** Below any adult resting HR; a sub-30 bpm sample mid-activity is a sensor artifact. */
const HR_MIN_PLAUSIBLE_BPM = 30
/** Above the ~220-age ceiling for any adult; dry-electrode strap static reads 220-250. */
const HR_MAX_PLAUSIBLE_BPM = 230
/** No cardiovascular system ramps this fast; sustained >10 bpm/s is electrical noise. */
const HR_MAX_DELTA_BPM_PER_SEC = 10
/** Corruption at 2% of samples is worth flagging but not worth discarding the stream. */
const HR_CORRUPTION_FLAG_RATIO = 0.02
/** At 5% the artifacts are systemic, not isolated, and derived HR facts stop being safe. */
const HR_CORRUPTION_UNUSABLE_RATIO = 0.05

/**
 * A live reading inside CW-395's plausible band. Dropouts (zero / non-finite)
 * and out-of-band artifacts are neither: they are counted by their own ratios in
 * `getHrStats`, so nothing here judges them twice.
 */
function isPlausibleHrSample(value: number | undefined): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= HR_MIN_PLAUSIBLE_BPM &&
    value <= HR_MAX_PLAUSIBLE_BPM
  )
}

export function getHrStats(workout: any) {
  const hrStream = asNumberArray(workout?.streams?.heartrate)
  if (hrStream.length === 0) {
    return {
      zeroRatio: workout?.averageHr ? 0 : null,
      missingRatio: workout?.averageHr ? 0 : null,
      implausibleRatio: workout?.averageHr ? 0 : null,
      jumpRatio: workout?.averageHr ? 0 : null,
      artifactFlag: false,
      usable: Boolean(workout?.averageHr)
    }
  }

  const invalidCount = hrStream.filter((value) => !Number.isFinite(value) || value <= 0).length
  const zeroCount = hrStream.filter((value) => value === 0).length
  const validCount = hrStream.filter((value) => value > 0).length
  const zeroRatio = zeroCount / hrStream.length
  const missingRatio = invalidCount / hrStream.length

  // Dropouts (zero / non-finite) are already counted above; only live readings are judged
  // for plausibility so a gappy stream is not penalised twice for the same samples.
  const implausibleCount = hrStream.filter(
    (value) =>
      Number.isFinite(value) &&
      value > 0 &&
      (value < HR_MIN_PLAUSIBLE_BPM || value > HR_MAX_PLAUSIBLE_BPM)
  ).length
  const implausibleRatio = implausibleCount / hrStream.length

  // Rate of change is measured per *second*, not per sample: streams arrive at 1 Hz, 5 s
  // or 30 s cadence, and treating a legitimate 30 bpm rise across a 5 s gap as a 30 bpm/s
  // jump is exactly how a healthy interval session would get its HR wrongly suppressed.
  // Without a usable time stream we assume 1 Hz.
  //
  // A pair is only judged when both samples are live and already within the plausible
  // band. Dropouts are counted by zeroRatio and out-of-range spikes by implausibleRatio;
  // counting them here too would charge one defect to two ratios and push streams past
  // the degrade threshold on the strength of a single artifact. The two checks therefore
  // stay orthogonal: this one catches impossible movement between believable values.
  const isLivePlausible = isPlausibleHrSample
  const timeStream = asNumberArray(workout?.streams?.time)
  const hasAlignedTime = timeStream.length === hrStream.length
  let jumpCount = 0
  for (let index = 1; index < hrStream.length; index += 1) {
    const previous = hrStream[index - 1]
    const current = hrStream[index]
    if (!isLivePlausible(previous) || !isLivePlausible(current)) continue
    const currentTime = timeStream[index]
    const previousTime = timeStream[index - 1]
    const rawDelta =
      hasAlignedTime && typeof currentTime === 'number' && typeof previousTime === 'number'
        ? currentTime - previousTime
        : 1
    const seconds = Number.isFinite(rawDelta) && rawDelta > 0 ? rawDelta : 1
    if (Math.abs(current - previous) / seconds > HR_MAX_DELTA_BPM_PER_SEC) jumpCount += 1
  }
  const jumpRatio = jumpCount / hrStream.length

  const dropoutFlag = zeroRatio >= 0.05 || missingRatio >= 0.15
  const corruptionFlag =
    implausibleRatio >= HR_CORRUPTION_FLAG_RATIO || jumpRatio >= HR_CORRUPTION_FLAG_RATIO
  const corruptionDisqualifying =
    implausibleRatio >= HR_CORRUPTION_UNUSABLE_RATIO || jumpRatio >= HR_CORRUPTION_UNUSABLE_RATIO
  const artifactFlag = dropoutFlag || corruptionFlag
  // Note the asymmetry: dropouts disqualify at the flag threshold (unchanged behaviour),
  // but corruption only disqualifies at the higher threshold, so a handful of isolated
  // spikes surfaces as an artifact without deleting an otherwise good stream.
  const usable =
    validCount >= Math.max(60, hrStream.length * 0.75) && !dropoutFlag && !corruptionDisqualifying

  return {
    zeroRatio: round(zeroRatio, 3),
    missingRatio: round(missingRatio, 3),
    implausibleRatio: round(implausibleRatio, 3),
    jumpRatio: round(jumpRatio, 3),
    artifactFlag,
    usable
  }
}

/**
 * The highest heart-rate sample in `workout` that CW-395's plausibility rules
 * accept, or `null` when the stream carries none.
 *
 * `getHrStats` asks "is this stream trustworthy as a whole", and answers in
 * ratios. That is the wrong question for a peak, which is decided by a single
 * sample: one 240 bpm artifact in an hour of clean telemetry moves no ratio past
 * its threshold, so the stream stays `usable` while its raw `Math.max` is strap
 * static. The two are companions on the same two rules and the same constants —
 * no second plausibility standard is introduced here:
 *
 * 1. The sample sits inside the plausible band (`HR_MIN/MAX_PLAUSIBLE_BPM`).
 * 2. It is not an isolated spike. A sample the stream both jumps *to* and jumps
 *    away *from* faster than `HR_MAX_DELTA_BPM_PER_SEC` is electrical noise, not
 *    a heart rate. Both sides are required on purpose: the start of a hard
 *    interval arrives just as abruptly, but it is then *held*, so it departs
 *    within the rate limit and is kept. A sample that arrives implausibly at the
 *    very start or end of the stream has nothing to corroborate it and is dropped.
 *
 * Dropouts are skipped rather than compared against — a zero is a missing
 * sample, not a heart rate — and deltas are measured against real elapsed time
 * rather than sample index, both matching `getHrStats`.
 *
 * Read this for a value that will be shown to, or acted on by, an athlete (the
 * first max-HR nomination in `thresholdDetectionService`, CW-446). It is not a
 * substitute for `getHrStats`: a stream flagged unusable there should not be
 * nominating anything, whatever its cleanest sample says.
 */
export function getPlausibleHrPeak(workout: any): number | null {
  const hrStream = asNumberArray(workout?.streams?.heartrate)
  if (hrStream.length === 0) return null

  const timeStream = asNumberArray(workout?.streams?.time)
  const hasAlignedTime = timeStream.length === hrStream.length

  const live: { value: number; timeSec: number }[] = []
  for (let index = 0; index < hrStream.length; index += 1) {
    const value = hrStream[index]
    if (!isPlausibleHrSample(value)) continue
    const stamp = hasAlignedTime ? timeStream[index] : undefined
    live.push({
      value,
      timeSec: typeof stamp === 'number' && Number.isFinite(stamp) ? stamp : index
    })
  }
  if (live.length === 0) return null

  const exceedsRate = (
    from: { value: number; timeSec: number },
    to: { value: number; timeSec: number }
  ) => {
    const rawDelta = to.timeSec - from.timeSec
    const seconds = Number.isFinite(rawDelta) && rawDelta > 0 ? rawDelta : 1
    return Math.abs(to.value - from.value) / seconds > HR_MAX_DELTA_BPM_PER_SEC
  }

  let peak: number | null = null
  for (let index = 0; index < live.length; index += 1) {
    const sample = live[index]!
    const previous = live[index - 1]
    const next = live[index + 1]
    const arrivedImplausibly = previous ? exceedsRate(previous, sample) : true
    const departedImplausibly = next ? exceedsRate(sample, next) : true
    if (arrivedImplausibly && departedImplausibly) continue
    if (peak === null || sample.value > peak) peak = sample.value
  }

  return peak
}

function getAnalysisMode(params: {
  family: ReturnType<typeof getWorkoutFamily>
  powerSourceType: PowerSourceType
  hrUsable: boolean
  hasPace: boolean
  hasRpe: boolean
}) {
  if (params.family === 'run' && params.hasPace) return 'pace'
  if (params.powerSourceType === 'measured') return params.hrUsable ? 'mixed' : 'power'
  if (params.powerSourceType === 'estimated') {
    /**
     * Rides never lead on speed (CW-437).
     *
     * This branch predates CW-394, when `'estimated'` meant runs and ski — modalities
     * where pace really is the primary effort metric. CW-394 made
     * `inferPowerSourceType` classify a Strava ride whose `device_watts` is explicitly
     * `false` as estimated, which routed real outdoor rides here for the first time.
     *
     * Cycling speed is a far weaker proxy for effort than running pace: wind, gradient
     * and drafting move it independently of the work done, so the same 200 W produces
     * wildly different speeds into a headwind and down a descent. Leading the analysis
     * with speed would build pacing narratives on the wrong signal, so an
     * estimated-power ride resolves to `'mixed'` — which already means "no single
     * metric leads", the honest description of that session. Run and ski behaviour is
     * deliberately untouched (runs are caught by the `family === 'run'` rule above).
     */
    if (params.family === 'ride') return 'mixed'
    return params.hasPace ? 'pace' : 'mixed'
  }
  if (params.hrUsable) return 'mixed'
  if (params.hasRpe) return 'rpe'
  return 'mixed'
}

/**
 * Written out rather than inferred: an inferred object literal widens the string-literal
 * unions to `string`, which would erase `AnalysisMode` and the workout family at the
 * destructuring sites in both builders.
 */
type SharedAnalysisSignals = {
  family: ReturnType<typeof getWorkoutFamily>
  durationMinutes: number
  rpe: number | null
  hrStats: ReturnType<typeof getHrStats>
  powerSourceType: PowerSourceType
  powerAbsoluteUsable: boolean
  powerRelativeUsable: boolean
  hasPace: boolean
  analysisMode: AnalysisMode
}

/**
 * The derivations both facts builders need, computed once (CW-438).
 *
 * `buildWorkoutAnalysisFacts` (V1) and `buildWorkoutAnalysisFactsV2` used to derive HR
 * usability, power provenance and the analysis mode independently, from expressions that
 * happened to be identical. Nothing enforced that: the two builders could silently
 * disagree about whether HR was usable or whether power was measured, and no test would
 * fail. CW-394, CW-395 and CW-437 each had to land their fix in both copies and were only
 * correct because the implementer noticed the duplication. Deriving these here makes
 * agreement structural rather than a convention someone has to remember — and the
 * `V1/V2 shared derivation agreement (CW-438)` suite fails if either builder drifts back
 * to computing one of these itself.
 *
 * Only what both builders consume belongs here — anything a single builder needs
 * (V1's `impactProfile`/`sessionRpeLoad`, V2's `refs`) stays in that builder.
 */
function deriveSharedAnalysisSignals(workout: any): SharedAnalysisSignals {
  const family = getWorkoutFamily(workout?.type)
  const durationMinutes = Math.round((workout?.durationSec || 0) / 60)
  const rpe =
    workout?.rpe ??
    (workout?.sessionRpe && durationMinutes > 0
      ? Math.round(workout.sessionRpe / durationMinutes)
      : null) ??
    null
  const hrStats = getHrStats(workout)
  const powerSourceType = inferPowerSourceType(workout, family)
  const powerAbsoluteUsable = powerSourceType === 'measured'
  const powerRelativeUsable =
    powerSourceType !== 'unknown' ||
    Boolean(workout?.averageWatts) ||
    Boolean(workout?.normalizedPower) ||
    asNumberArray(workout?.streams?.watts).length > 0 ||
    asNumberArray(workout?.streams?.powerZoneTimes).some((value) => value > 0)
  const hasPace =
    Boolean(workout?.averageSpeed) || asNumberArray(workout?.streams?.velocity).length > 0
  const analysisMode = getAnalysisMode({
    family,
    powerSourceType,
    hrUsable: hrStats.usable,
    hasPace,
    hasRpe: Boolean(rpe)
  })

  return {
    family,
    durationMinutes,
    rpe,
    hrStats,
    powerSourceType,
    powerAbsoluteUsable,
    powerRelativeUsable,
    hasPace,
    analysisMode
  }
}

function deriveSubjectiveObjectiveGap(
  sessionRpeLoad: number | null,
  objectiveLoad: number | null
): FactSeverity {
  if (sessionRpeLoad === null || objectiveLoad === null || objectiveLoad <= 0) return 'unknown'
  const ratio = sessionRpeLoad / objectiveLoad
  if (ratio >= 1.6 || ratio <= 0.6) return 'high'
  if (ratio >= 1.3 || ratio <= 0.8) return 'moderate'
  return 'low'
}

function deriveMusculoskeletalToll(params: {
  impactProfile: 'low' | 'medium' | 'high'
  sessionRpeLoad: number | null
  objectiveLoad: number | null
}) {
  const { impactProfile, sessionRpeLoad, objectiveLoad } = params
  if (sessionRpeLoad === null) return 'unknown'
  const ratio = objectiveLoad && objectiveLoad > 0 ? sessionRpeLoad / objectiveLoad : null
  if (impactProfile === 'high') {
    if (sessionRpeLoad >= 300 || (ratio !== null && ratio >= 1.25)) return 'high'
    if (sessionRpeLoad >= 180 || (ratio !== null && ratio >= 0.95)) return 'moderate'
    return 'low'
  }
  if (impactProfile === 'medium') {
    if (sessionRpeLoad >= 360 || (ratio !== null && ratio >= 1.4)) return 'high'
    if (sessionRpeLoad >= 220 || (ratio !== null && ratio >= 1.05)) return 'moderate'
    return 'low'
  }
  if (sessionRpeLoad >= 420 || (ratio !== null && ratio >= 1.5)) return 'high'
  if (sessionRpeLoad >= 260 || (ratio !== null && ratio >= 1.15)) return 'moderate'
  return 'low'
}

function deriveDecoupling(
  workout: any,
  hrUsable: boolean,
  warmupExcludedMinutes: number,
  family?: ReturnType<typeof getWorkoutFamily>,
  motionPattern?: MotionPattern
) {
  const durationMinutes = Math.round((workout?.durationSec || 0) / 60)
  const fallback = round(workout?.decoupling, 1)
  if (family && family !== 'ride' && family !== 'run') {
    return {
      valid: false,
      effective: null,
      direction: 'unknown' as const,
      confidence: 'low' as FactConfidence,
      steadyStateSegmentsAvailable: false
    }
  }
  if (motionPattern?.stopGoLikely) {
    return {
      valid: false,
      effective: fallback,
      direction:
        fallback === null
          ? ('unknown' as const)
          : fallback < 0
            ? ('efficiency_gain' as const)
            : fallback > 3
              ? ('positive_drift' as const)
              : ('stable' as const),
      confidence: 'low' as FactConfidence,
      steadyStateSegmentsAvailable: false
    }
  }
  if (!hrUsable || durationMinutes < 40) {
    return {
      valid: false,
      effective: fallback,
      direction: 'unknown' as const,
      confidence: 'low' as FactConfidence,
      steadyStateSegmentsAvailable: false
    }
  }

  // Prefer the canonical stored metric when it exists so AI commentary stays
  // consistent with the workout record and UI surfaces that already expose it.
  if (fallback !== null) {
    return {
      valid: true,
      effective: fallback,
      direction:
        fallback < -3
          ? ('efficiency_gain' as const)
          : fallback > 3
            ? ('positive_drift' as const)
            : ('stable' as const),
      confidence: 'high' as FactConfidence,
      steadyStateSegmentsAvailable: durationMinutes >= 50
    }
  }

  const time = asNumberArray(workout?.streams?.time)
  const power = asNumberArray(workout?.streams?.watts)
  const paceProxy = asNumberArray(workout?.streams?.velocity)
  const hr = asNumberArray(workout?.streams?.heartrate)
  const usePower = power.length === time.length && hasReadings(power)
  const workload = usePower ? power : paceProxy

  if (time.length > 0 && workload.length === time.length && hr.length === time.length) {
    const drift = calculateAerobicDecoupling(time, workload, hr, {
      skipSeconds: warmupExcludedMinutes * 60,
      ...(usePower ? {} : { workAbove: MOVING_SPEED })
    })

    if (drift !== null) {
      const effective = round(drift * 100, 1)
      const direction =
        effective === null
          ? ('unknown' as const)
          : effective < -3
            ? ('efficiency_gain' as const)
            : effective > 3
              ? ('positive_drift' as const)
              : ('stable' as const)
      return {
        valid: effective !== null,
        effective,
        direction,
        confidence: (durationMinutes >= 75 ? 'high' : 'medium') as FactConfidence,
        steadyStateSegmentsAvailable: true
      }
    }
  }

  if (fallback === null) {
    return {
      valid: false,
      effective: null,
      direction: 'unknown' as const,
      confidence: 'low' as FactConfidence,
      steadyStateSegmentsAvailable: false
    }
  }

  return {
    valid: true,
    effective: fallback,
    direction:
      fallback < -3
        ? ('efficiency_gain' as const)
        : fallback > 3
          ? ('positive_drift' as const)
          : ('stable' as const),
    confidence: 'low' as FactConfidence,
    steadyStateSegmentsAvailable: durationMinutes >= 50
  }
}

function detectNormalHrLag(
  workout: any,
  family: ReturnType<typeof getWorkoutFamily>,
  hrUsable: boolean
) {
  if (!hrUsable || (family !== 'ride' && family !== 'run')) return false
  const time = asNumberArray(workout?.streams?.time)
  const watts = asNumberArray(workout?.streams?.watts)
  const hr = asNumberArray(workout?.streams?.heartrate)

  if (time.length === 0 || watts.length !== time.length || hr.length !== time.length) return false

  for (let index = 10; index < time.length - 20; index++) {
    const prevPower = watts[index - 1]!
    const nextPower = watts[index]!
    const jump = nextPower - prevPower
    if (jump < 60) continue
    const baselineHr = hr[index - 1]!
    const immediateHr = hr[index]!
    const laterIndex = Math.min(time.length - 1, index + 10)
    const laterHr = hr[laterIndex]!
    if (baselineHr > 0 && immediateHr > 0 && laterHr > 0) {
      if (immediateHr - baselineHr <= 3 && laterHr - baselineHr >= 5) {
        return true
      }
    }
  }

  return false
}

function deriveLrBalance(workout: any) {
  const rawRightPct =
    workout?.lrBalance !== null && workout?.lrBalance !== undefined
      ? Number(workout.lrBalance)
      : null
  const unavailable = {
    sourceSemantics: 'unknown' as LrSourceSemantics,
    inversionSuspected: false,
    correctedLeftPct: null,
    correctedRightPct: null,
    interpretationMode: 'disabled' as LrInterpretationMode,
    correctionReason:
      rawRightPct === null ? 'No L/R balance data available.' : 'Unable to infer channel semantics.'
  }

  if (rawRightPct === null || !Number.isFinite(rawRightPct)) return unavailable

  const lower =
    `${workout?.deviceName || ''} ${workout?.title || ''} ${workout?.description || ''} ${workout?.source || ''}`.toLowerCase()
  const leftPct = 100 - rawRightPct
  const humanVsMotor = ['bulcan', 'bosch', 'cargo', 'e-bike', 'ebike'].some((token) =>
    lower.includes(token)
  )

  if (humanVsMotor) {
    const inversionSuspected = rawRightPct >= 60
    return {
      sourceSemantics: 'human_vs_motor' as LrSourceSemantics,
      inversionSuspected,
      correctedLeftPct: inversionSuspected ? round(rawRightPct, 1) : round(leftPct, 1),
      correctedRightPct: inversionSuspected ? round(leftPct, 1) : round(rawRightPct, 1),
      interpretationMode: inversionSuspected
        ? ('corrected' as LrInterpretationMode)
        : ('disabled' as LrInterpretationMode),
      correctionReason: inversionSuspected
        ? 'Cargo/e-bike semantics likely inverted. Swapped channels for inspection.'
        : 'Detected cargo/e-bike semantics; disabled biomechanical left/right interpretation.'
    }
  }

  return {
    sourceSemantics: 'true_left_right' as LrSourceSemantics,
    inversionSuspected: false,
    correctedLeftPct: round(leftPct, 1),
    correctedRightPct: round(rawRightPct, 1),
    interpretationMode: 'normal' as LrInterpretationMode,
    correctionReason: null
  }
}

function detectErg(workout: any, plannedWorkout: any) {
  const reasons: string[] = []
  const deviceContext = `${workout?.deviceName || ''} ${workout?.source || ''}`.toLowerCase()
  const hasExplicitHint =
    ['trainerroad', 'erg', 'wahoo systm', 'bkool'].some((token) => deviceContext.includes(token)) ||
    Boolean((workout?.rawJson as any)?.erg) ||
    Boolean((workout?.rawJson as any)?.erg_mode)

  if (hasExplicitHint) {
    reasons.push('Explicit trainer-control metadata detected.')
    return {
      detected: true,
      confidence: 'high' as FactConfidence,
      source: 'explicit' as ErgSource,
      powerControlMode: 'erg' as PowerControlMode,
      reasons
    }
  }

  const trainer = Boolean(workout?.trainer)
  const targetPower = asNumberArray(workout?.streams?.targetPower)
  const watts = asNumberArray(workout?.streams?.watts)
  const cadence = asNumberArray(workout?.streams?.cadence)
  const hasStructuredPlan = Boolean(plannedWorkout?.structuredWorkout)

  if (!trainer) {
    return {
      detected: false,
      confidence: 'low' as FactConfidence,
      source: 'unknown' as ErgSource,
      powerControlMode: 'unknown' as PowerControlMode,
      reasons: ['Indoor trainer flag not present.']
    }
  }

  if (targetPower.length > 30 && watts.length === targetPower.length) {
    const active = targetPower
      .map((target, index) => ({ target, actual: watts[index]! }))
      .filter((entry) => entry.target > 0 && entry.actual > 0)
    if (active.length >= 30) {
      const meanAbsPctError =
        active.reduce(
          (sum, entry) => sum + Math.abs(entry.actual! - entry.target) / entry.target,
          0
        ) / active.length
      const ratios = active.map(({ actual, target }) => actual / target)
      const meanRatio = ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length
      const variance =
        ratios.reduce((sum, ratio) => sum + (ratio - meanRatio) ** 2, 0) / ratios.length
      const cov = Math.sqrt(variance) / meanRatio
      const cadenceRange = valueRange(cadence)
      const cadenceSpread =
        cadenceRange && cadence.length === watts.length ? cadenceRange.max - cadenceRange.min : 0

      if (meanAbsPctError <= 0.06 && cov <= 0.08) {
        reasons.push('Target power stream and actual power stay tightly locked.')
        if (cadenceSpread >= 8) {
          reasons.push('Cadence varied while power remained pinned to target.')
        }
        return {
          detected: true,
          confidence:
            meanAbsPctError <= 0.04 ? ('high' as FactConfidence) : ('medium' as FactConfidence),
          source: 'inferred' as ErgSource,
          powerControlMode: 'erg' as PowerControlMode,
          reasons
        }
      }
    }
  }

  if (trainer && hasStructuredPlan) {
    reasons.push('Indoor trainer with structured workout context detected.')
    return {
      detected: false,
      confidence: 'low' as FactConfidence,
      source: 'inferred' as ErgSource,
      powerControlMode: 'resistance' as PowerControlMode,
      reasons
    }
  }

  return {
    detected: false,
    confidence: 'low' as FactConfidence,
    source: 'unknown' as ErgSource,
    powerControlMode: trainer
      ? ('resistance' as PowerControlMode)
      : ('unknown' as PowerControlMode),
    reasons: ['No reliable ERG signature detected.']
  }
}

export function buildWorkoutAnalysisFacts({
  workout,
  sportSettings,
  plannedWorkout,
  userProfile
}: BuildWorkoutAnalysisFactsOptions): WorkoutAnalysisFacts {
  const computedFrom = ['workout.summary']
  const unavailableInputs: string[] = []
  const disabledInterpretations: string[] = []

  if (workout?.rawJson) computedFrom.push('workout.rawJson')
  else unavailableInputs.push('workout.rawJson')

  if (workout?.streams) computedFrom.push('workout.streams')
  else unavailableInputs.push('workout.streams')

  if (plannedWorkout) computedFrom.push('plannedWorkout')
  else unavailableInputs.push('plannedWorkout')

  if (sportSettings) computedFrom.push('sportSettings')
  else unavailableInputs.push('sportSettings')

  if (userProfile) computedFrom.push('userProfile')
  else unavailableInputs.push('userProfile')

  const {
    family,
    durationMinutes,
    rpe,
    hrStats,
    powerSourceType,
    powerAbsoluteUsable,
    powerRelativeUsable,
    analysisMode
  } = deriveSharedAnalysisSignals(workout)
  const impactProfile = inferImpactProfile(family)
  const sessionRpeLoad = workout?.sessionRpe ?? (rpe ? rpe * durationMinutes : null)
  const load = workout ?? {}
  const workKj = readWorkoutEnergy(load).kilojoules
  // The thresholds of the comparison are on the TSS scale, so TRIMP can't stand in.
  const objectiveLoad =
    (getStressScoreUnit(load) === 'TSS' && getStressScore(load)) || (workKj ? workKj / 4 : null)
  const subjectiveObjectiveGap = deriveSubjectiveObjectiveGap(sessionRpeLoad, objectiveLoad)
  const musculoskeletalToll = deriveMusculoskeletalToll({
    impactProfile,
    sessionRpeLoad,
    objectiveLoad
  })

  if (!hrStats.usable) {
    disabledInterpretations.push(
      'Heart-rate-derived analysis disabled because HR telemetry is missing or artifact-prone.'
    )
  }

  if (!powerAbsoluteUsable && powerRelativeUsable) {
    disabledInterpretations.push(
      'Absolute power benchmarking disabled because available power is estimated or uncertain.'
    )
  }

  const motionPattern = deriveMotionPattern(workout)

  const warmupExcludedMinutes = decouplingWarmupMinutes(sportSettings)
  const decoupling = deriveDecoupling(
    workout,
    hrStats.usable,
    warmupExcludedMinutes,
    family,
    motionPattern
  )
  if (!decoupling.valid) {
    disabledInterpretations.push(
      'Decoupling interpretation disabled because the workout lacks enough reliable steady-state HR/work data.'
    )
  }

  const normalHrLagExpected = family === 'ride' || family === 'run'
  const normalHrLagDetected = detectNormalHrLag(workout, family, hrStats.usable)

  const lrBalance = deriveLrBalance(workout)
  if (lrBalance.interpretationMode === 'disabled') {
    disabledInterpretations.push(
      lrBalance.correctionReason || 'L/R balance interpretation disabled.'
    )
  }
  if (lrBalance.interpretationMode === 'corrected') {
    disabledInterpretations.push('L/R balance channels were corrected before interpretation.')
  }

  const erg = detectErg(workout, plannedWorkout)
  if (erg.detected) {
    disabledInterpretations.push(
      'Pacing discipline should be interpreted with ERG trainer control in mind.'
    )
  }

  const facts: WorkoutAnalysisFacts = {
    subjective: {
      rpe: rpe ?? null,
      sessionRpeLoad: sessionRpeLoad ?? null,
      subjectiveObjectiveGap,
      musculoskeletalToll,
      impactProfile
    },
    telemetry: {
      analysisMode,
      hrUsable: hrStats.usable,
      hrZeroRatio: hrStats.zeroRatio,
      hrMissingRatio: hrStats.missingRatio,
      hrArtifactFlag: hrStats.artifactFlag,
      powerSourceType,
      powerAbsoluteUsable,
      powerRelativeUsable,
      lrBalanceUsable: lrBalance.interpretationMode !== 'disabled'
    },
    physiology: {
      normalHrLagExpected,
      normalHrLagDetected,
      steadyStateSegmentsAvailable: decoupling.steadyStateSegmentsAvailable,
      warmupExcludedMinutes,
      decouplingValid: decoupling.valid,
      decouplingEffective: decoupling.effective,
      decouplingDirection: decoupling.direction as DecouplingDirection | 'unknown',
      decouplingConfidence: decoupling.confidence as FactConfidence
    },
    lrBalance,
    erg,
    debugMeta: {
      factVersion: 'v1',
      computedFrom,
      unavailableInputs,
      disabledInterpretations,
      promptDecisions: {}
    }
  }

  facts.debugMeta.promptDecisions = buildPromptDecisions(facts)
  return facts
}

function buildPromptDecisions(facts: WorkoutAnalysisFacts): Record<string, PromptDecision> {
  const disabledInterpretationsText = facts.debugMeta.disabledInterpretations.join(' ')
  const decisions: Record<string, PromptDecision> = {}
  const set = (path: string, include: boolean, reason: string) => {
    decisions[path] = { include, reason }
  }

  set(
    'subjective.rpe',
    facts.subjective.rpe !== null,
    facts.subjective.rpe !== null
      ? 'Subjective effort is present and helps anchor athlete-reported load.'
      : 'No reported RPE is available for this workout.'
  )
  set(
    'subjective.sessionRpeLoad',
    facts.subjective.sessionRpeLoad !== null,
    facts.subjective.sessionRpeLoad !== null
      ? 'Total subjective session load is available and useful for prompt context.'
      : 'Session RPE load cannot be derived without RPE.'
  )
  set(
    'subjective.subjectiveObjectiveGap',
    facts.subjective.subjectiveObjectiveGap !== 'unknown',
    facts.subjective.subjectiveObjectiveGap !== 'unknown'
      ? 'Useful when subjective load can be compared against objective load.'
      : 'No meaningful subjective-objective comparison is available.'
  )
  set(
    'subjective.musculoskeletalToll',
    facts.subjective.musculoskeletalToll !== 'unknown',
    facts.subjective.musculoskeletalToll !== 'unknown'
      ? 'Adds non-cardiac session toll context for interpretation.'
      : 'No reliable musculoskeletal toll estimate is available.'
  )
  set(
    'subjective.impactProfile',
    true,
    'Sport impact profile is stable context and helps frame subjective load.'
  )

  set('telemetry.analysisMode', true, 'Primary analysis mode should always guide prompt emphasis.')
  set(
    'telemetry.hrUsable',
    true,
    facts.telemetry.hrUsable
      ? 'Prompt should know HR is safe to use.'
      : 'Prompt should know HR-derived reasoning must be suppressed.'
  )
  set(
    'telemetry.hrZeroRatio',
    facts.telemetry.hrZeroRatio !== null && !facts.telemetry.hrUsable,
    facts.telemetry.hrZeroRatio !== null && !facts.telemetry.hrUsable
      ? 'Zero-rate evidence explains why HR is being suppressed.'
      : 'Zero-rate summary adds little when HR is usable or no HR stream exists.'
  )
  set(
    'telemetry.hrMissingRatio',
    facts.telemetry.hrMissingRatio !== null && !facts.telemetry.hrUsable,
    facts.telemetry.hrMissingRatio !== null && !facts.telemetry.hrUsable
      ? 'Missing-rate evidence explains why HR is being suppressed.'
      : 'Missing-rate summary adds little when HR is usable or no HR stream exists.'
  )
  set(
    'telemetry.hrArtifactFlag',
    !facts.telemetry.hrUsable || facts.telemetry.hrArtifactFlag,
    !facts.telemetry.hrUsable || facts.telemetry.hrArtifactFlag
      ? 'Prompt should know HR artifacts were detected.'
      : 'Artifact flag adds no value when HR telemetry is clean.'
  )
  set(
    'telemetry.powerSourceType',
    facts.telemetry.powerSourceType !== 'unknown',
    facts.telemetry.powerSourceType !== 'unknown'
      ? 'Prompt should know whether power is measured or estimated.'
      : 'No trustworthy power provenance is available.'
  )
  set(
    'telemetry.powerAbsoluteUsable',
    facts.telemetry.powerSourceType !== 'unknown',
    facts.telemetry.powerSourceType !== 'unknown'
      ? 'Prompt should know whether absolute power comparisons are safe.'
      : 'No power source is available, so absolute-use status is not meaningful.'
  )
  set(
    'telemetry.powerRelativeUsable',
    facts.telemetry.powerSourceType !== 'unknown' || facts.telemetry.powerRelativeUsable,
    facts.telemetry.powerSourceType !== 'unknown' || facts.telemetry.powerRelativeUsable
      ? 'Prompt should know if power can still be used for relative comparison.'
      : 'No usable power context is available.'
  )
  set(
    'telemetry.lrBalanceUsable',
    true,
    facts.telemetry.lrBalanceUsable
      ? 'Prompt should know L/R balance can be interpreted.'
      : 'Prompt should know L/R balance must be ignored.'
  )

  set(
    'physiology.normalHrLagExpected',
    facts.telemetry.hrUsable && facts.physiology.normalHrLagExpected,
    facts.telemetry.hrUsable && facts.physiology.normalHrLagExpected
      ? 'Useful context to prevent false sensor-error interpretations.'
      : 'HR lag expectation is not meaningful without usable HR.'
  )
  set(
    'physiology.normalHrLagDetected',
    facts.telemetry.hrUsable && facts.physiology.normalHrLagDetected,
    facts.telemetry.hrUsable && facts.physiology.normalHrLagDetected
      ? 'Prompt should know the workout shows normal delayed HR kinetics.'
      : 'No detected HR lag signal needs to be explained.'
  )
  set(
    'physiology.steadyStateSegmentsAvailable',
    facts.physiology.steadyStateSegmentsAvailable,
    facts.physiology.steadyStateSegmentsAvailable
      ? 'Useful to support durability and decoupling interpretation.'
      : 'No steady-state segment support is available.'
  )
  set(
    'physiology.warmupExcludedMinutes',
    facts.physiology.decouplingValid,
    facts.physiology.decouplingValid
      ? 'Warm-up exclusion matters because decoupling is being considered.'
      : 'Warm-up exclusion adds no value when decoupling is ignored.'
  )
  set(
    'physiology.decouplingValid',
    true,
    facts.physiology.decouplingValid
      ? 'Prompt should know decoupling is safe to discuss.'
      : 'Prompt should know decoupling must be ignored.'
  )
  set(
    'physiology.decouplingEffective',
    facts.physiology.decouplingValid && facts.physiology.decouplingEffective !== null,
    facts.physiology.decouplingValid && facts.physiology.decouplingEffective !== null
      ? 'Effective decoupling adds actionable physiology context.'
      : 'No valid effective decoupling value is available.'
  )
  set(
    'physiology.decouplingDirection',
    facts.physiology.decouplingValid && facts.physiology.decouplingDirection !== 'unknown',
    facts.physiology.decouplingValid && facts.physiology.decouplingDirection !== 'unknown'
      ? 'Direction is useful when decoupling is valid.'
      : 'Direction is not meaningful without valid decoupling.'
  )
  set(
    'physiology.decouplingConfidence',
    facts.physiology.decouplingValid,
    facts.physiology.decouplingValid
      ? 'Confidence level helps the prompt calibrate how strongly to use decoupling.'
      : 'Confidence is not useful when decoupling is ignored.'
  )

  set(
    'lrBalance.sourceSemantics',
    facts.lrBalance.sourceSemantics !== 'unknown',
    facts.lrBalance.sourceSemantics !== 'unknown'
      ? 'Prompt should know what the balance channels likely represent.'
      : 'Unknown L/R semantics do not add useful prompt information.'
  )
  set(
    'lrBalance.inversionSuspected',
    facts.lrBalance.inversionSuspected,
    facts.lrBalance.inversionSuspected
      ? 'Prompt should know the channels may be inverted.'
      : 'No inversion signal was detected.'
  )
  set(
    'lrBalance.correctedLeftPct',
    facts.lrBalance.correctedLeftPct !== null && facts.telemetry.lrBalanceUsable,
    facts.lrBalance.correctedLeftPct !== null && facts.telemetry.lrBalanceUsable
      ? 'Corrected left percentage is usable for prompt interpretation.'
      : 'No meaningful corrected left percentage is available.'
  )
  set(
    'lrBalance.correctedRightPct',
    facts.lrBalance.correctedRightPct !== null && facts.telemetry.lrBalanceUsable,
    facts.lrBalance.correctedRightPct !== null && facts.telemetry.lrBalanceUsable
      ? 'Corrected right percentage is usable for prompt interpretation.'
      : 'No meaningful corrected right percentage is available.'
  )
  set(
    'lrBalance.interpretationMode',
    true,
    facts.lrBalance.interpretationMode === 'disabled'
      ? 'Prompt should know L/R balance is intentionally ignored.'
      : 'Prompt should know how L/R balance should be handled.'
  )
  set(
    'lrBalance.correctionReason',
    Boolean(facts.lrBalance.correctionReason),
    facts.lrBalance.correctionReason
      ? 'This explains why L/R balance was corrected or disabled.'
      : 'No correction explanation is available.'
  )

  set(
    'erg.detected',
    true,
    facts.erg.detected
      ? 'Prompt should know ERG was detected so pacing discipline is not overstated.'
      : 'Prompt should know no reliable ERG signature was found.'
  )
  set(
    'erg.confidence',
    facts.erg.source !== 'unknown' || facts.erg.detected,
    facts.erg.source !== 'unknown' || facts.erg.detected
      ? 'Confidence helps calibrate how strongly ERG inference should influence analysis.'
      : 'Confidence is not useful without a meaningful ERG signal.'
  )
  set(
    'erg.source',
    facts.erg.source !== 'unknown',
    facts.erg.source !== 'unknown'
      ? 'Prompt should know whether ERG came from explicit metadata or inference.'
      : 'ERG source is unknown and does not add useful context.'
  )
  set(
    'erg.powerControlMode',
    facts.erg.powerControlMode !== 'unknown',
    facts.erg.powerControlMode !== 'unknown'
      ? 'Prompt should know likely trainer control mode when available.'
      : 'No trainer control mode can be inferred.'
  )
  set(
    'erg.reasons',
    facts.erg.reasons.length > 0 && (facts.erg.detected || facts.erg.source !== 'unknown'),
    facts.erg.reasons.length > 0 && (facts.erg.detected || facts.erg.source !== 'unknown')
      ? 'Short reasons make the ERG decision auditable in the prompt.'
      : 'No meaningful ERG rationale needs to be included.'
  )

  set(
    'debugMeta.computedFrom',
    false,
    'Implementation/debug provenance should stay out of the AI prompt.'
  )
  set(
    'debugMeta.unavailableInputs',
    false,
    'Missing-input inventory is for debugging, not model context.'
  )
  set(
    'debugMeta.disabledInterpretations',
    disabledInterpretationsText.length > 0,
    disabledInterpretationsText.length > 0
      ? 'Prompt should receive the final interpretation suppressions, not all raw debug provenance.'
      : 'No disabled interpretations need to be communicated.'
  )

  return decisions
}

type FlattenedPlannedStep = {
  type: string
  durationSeconds: number
  /** Only for a step planned by distance alone, whose duration is an estimate. */
  distanceMeters?: number
  metric: 'power' | 'pace' | 'heartRate' | 'rpe' | null
  targetValue: number | null
  targetUnits: string | null
  targetRange?: { start: number; end: number }
  intensityFactor: number | null
  cadence: number | null
  ramp: boolean
  classification: 'work' | 'recovery'
  /** A short hard step of the warm-up (CW-1298). Laps may show it as work, which is no mismatch. */
  isPriming?: boolean
  /** Position among the executable steps of the plan. */
  stepIndex?: number
}

type ActualInterval = {
  type: string
  durationSeconds: number
  /** As the lap says it. Detected intervals do not have it. */
  distanceMeters?: number
  avgPower: number | null
  avgHr: number | null
  avgSpeed: number | null
  avgCadence: number | null
  /**
   * Intensity factor — a fraction of threshold (~0.3–1.5), the same scale as
   * `FlattenedPlannedStep.intensityFactor`. Normalised in `mapIntervalsToActual`
   * (see `toIntervalIntensityFactor`); `null` when the source carries no
   * intensity signal at all, which is always the case for engine-detected
   * intervals.
   */
  intensity: number | null
  matchScore: number | null
  confidence: number | null
  ambiguityNote: string | null
  classification: 'work' | 'recovery'
  /**
   * Where this segment sits in the sample streams, inclusive on both ends.
   *
   * Both provider laps (`icu_intervals[].start_index`) and engine-detected
   * intervals (`interval-detection.ts`) carry these; they are `null` for any
   * source that does not, and every consumer must treat them as optional.
   * Without them a signal cannot be measured *inside* a rep — which is exactly
   * why rep-scoped execution stability reports itself as not applicable rather
   * than falling back to a session-wide number (CW-393).
   */
  startIndex: number | null
  endIndex: number | null
  /** The `stepIndex` this was detected as. Provider laps do not say. */
  plannedStepIndex?: number
}

export type AnalysisRefs = {
  ftp: number
  /** The FTP that the plan's relative power targets were sent with, where it is another one. */
  plannedFtp?: number
  lthr: number
  maxHr: number
  thresholdPace: number
  hrZones?: any[]
  powerZones?: any[]
  paceZones?: any[]
}

type PlannedStepMetric = MetricTarget

export type ActualIntervalForAnalysis = ActualInterval

type AthleteThresholds = { ftp?: number | null; lthr?: number | null; maxHr?: number | null }

/**
 * The athlete's reference values for a workout, the same for the page and for every analysis: the
 * workout's own FTP, then the settings of the sport, then the profile. An FTP of cycling that is
 * stored with another sport comes after the settings. The highest heart rate of the workout itself is
 * no reference, it would drift from session to session.
 */
export function resolveIntervalRefs(
  workout: any,
  sportSettings: any,
  athlete: AthleteThresholds | null | undefined = workout?.user
): AnalysisRefs {
  return {
    ftp: Number(
      (hasFtpOfItsSport(workout ?? {}) && workout?.ftp) ||
        sportSettings?.ftp ||
        workout?.ftp ||
        athlete?.ftp ||
        0
    ),
    plannedFtp: Number(sportSettings?.plannedFtp) || undefined,
    lthr: Number(sportSettings?.lthr ?? athlete?.lthr ?? 0),
    maxHr: Number(sportSettings?.maxHr ?? athlete?.maxHr ?? 0),
    // In m/s
    thresholdPace: Number(sportSettings?.thresholdPace || 0),
    hrZones: sportSettings?.hrZones || [],
    powerZones: sportSettings?.powerZones || [],
    paceZones: sportSettings?.paceZones || []
  }
}

/**
 * The given references, or for scripts without sport settings those that the workout carries. Only
 * there the highest heart rate of the workout is the last resort.
 */
function resolveAnalysisRefs(workout: any, refs?: AnalysisRefs): AnalysisRefs {
  if (refs) return refs
  const carried = resolveIntervalRefs(workout, workout?.sportSettings)
  return { ...carried, maxHr: carried.maxHr || Number(workout?.maxHr || 0) }
}

function getPromptFactValueByPath(value: unknown, path: string) {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (!acc || typeof acc !== 'object') return undefined
    return (acc as Record<string, unknown>)[key]
  }, value)
}

function inferHrArtifactSeverity(stats: ReturnType<typeof getHrStats>): HrArtifactSeverity {
  const zeroRatio = stats.zeroRatio ?? 0
  const missingRatio = stats.missingRatio ?? 0
  const implausibleRatio = stats.implausibleRatio ?? 0
  const jumpRatio = stats.jumpRatio ?? 0
  // Dropouts and corruption are graded on separate ladders because their thresholds
  // differ: missing samples are tolerated up to 15%, whereas 5% of physiologically
  // impossible readings already means the sensor was misbehaving for the whole session.
  const dropoutRatio = Math.max(zeroRatio, missingRatio)
  const corruptionRatio = Math.max(implausibleRatio, jumpRatio)
  if (!stats.usable && corruptionRatio >= HR_CORRUPTION_UNUSABLE_RATIO) return 'high'
  if (!stats.usable && dropoutRatio >= 0.2) return 'high'
  if (!stats.usable && dropoutRatio >= 0.1) return 'moderate'
  if (stats.artifactFlag || dropoutRatio > 0 || corruptionRatio > 0) return 'low'
  return 'none'
}

/**
 * Adapter from the V2 facts to the metric-priority resolver (CW-397).
 *
 * The prompt used to state a `**Hard Rule**` naming the athlete's preferred
 * primary metric while the facts block a few sections away reported that same
 * metric as unusable. Feeding the facts back into the resolver is what makes the
 * two sections agree by construction rather than by luck.
 */
export function deriveMetricUsabilitySignals(
  facts?: WorkoutAnalysisFactsV2 | null,
  workoutType?: string | null
): MetricUsabilitySignals | undefined {
  if (!facts?.guardrails) return undefined
  const { telemetry, archetype } = facts.guardrails
  return {
    hrUsable: telemetry.hrUsable,
    hrArtifactSeverity: telemetry.hrArtifactSeverity,
    // Relative usability is enough to lead an analysis: an estimated-power ride
    // can still be judged on its own power trace, just not benchmarked absolutely.
    powerUsable: telemetry.powerAbsoluteUsable || telemetry.powerRelativeUsable,
    // Reported as the facts report it. Whether pace may *lead* is a separate
    // question, answered below, so the prompt never claims a ride's perfectly
    // good speed telemetry is unusable.
    paceUsable: telemetry.paceUsable,
    paceMayLead: mayPaceLeadTheAnalysis(getWorkoutFamily(workoutType)),
    factsPrimaryMetric: archetype?.primaryMetric ?? null
  }
}

/**
 * Whether pace is allowed to *lead* the analysis -- a question about the sport,
 * not about the data.
 *
 * CW-437's rule is specifically about cycling: speed moves with wind, gradient
 * and drafting independently of the work done, so it is a poor effort proxy on a
 * bike. It says nothing about swimming, rowing, skiing or walking, where pace is
 * the effort metric and `PACE_*` is a first-class, user-selectable preference.
 *
 * So the gate is the ride family. `analysisMode` cannot serve as the test:
 * `getAnalysisMode` only returns `'pace'` for runs and power-carrying ski, so
 * swim, row, walk and most ski sessions resolve to `'mixed'`.
 */
function mayPaceLeadTheAnalysis(family: ReturnType<typeof getWorkoutFamily>): boolean {
  return family !== 'ride'
}

const METRIC_KEY_TO_TARGET: Record<string, MetricTarget> = {
  HR: 'heartRate',
  PACE: 'pace',
  POWER: 'power'
}

/**
 * Adherence target order after unusable metrics are demoted (CW-397).
 *
 * `deriveAdherence` picks which target a planned step is scored against, so a
 * step carrying both a power and an HR target used to be judged on HR at the
 * seeded `HR_PACE_POWER` default even when the HR trace was unusable. Reordering
 * here routes adherence through the same demotion the prompt uses. `rpe` is not
 * part of the preference order and stays last: it is a fallback, never a promotion.
 */
export function resolveAdherenceMetricOrder(
  loadPreference: string | null | undefined,
  usability: MetricUsability,
  factsPrimaryMetric?: MetricUsabilitySignals['factsPrimaryMetric']
): MetricTarget[] {
  const legacyOrder = parseLegacyLoadPreference(loadPreference)
  const resolved = resolveMetricPriorityOrder(
    parseLoadPreference(loadPreference),
    usability,
    factsPrimaryMetric
  )

  const order: MetricTarget[] = []
  for (const key of resolved) {
    const metric = METRIC_KEY_TO_TARGET[key]
    if (metric && legacyOrder.includes(metric) && !order.includes(metric)) order.push(metric)
  }
  for (const metric of legacyOrder) {
    if (!order.includes(metric)) order.push(metric)
  }
  return order
}

function inferPaceConfidence(
  workout: any,
  family: ReturnType<typeof getWorkoutFamily>
): PaceConfidence {
  const velocity = asNumberArray(workout?.streams?.velocity)
  if (
    family !== 'run' &&
    !String(workout?.type || '')
      .toLowerCase()
      .includes('treadmill')
  ) {
    return velocity.length > 0 || workout?.averageSpeed ? 'medium' : 'unknown'
  }
  if (
    String(workout?.type || '')
      .toLowerCase()
      .includes('treadmill')
  )
    return 'high'
  if (velocity.length >= 120) return 'high'
  if (velocity.length > 0 || workout?.averageSpeed) return 'medium'
  return 'low'
}

export function getStructuredSteps(structuredWorkout: any): any[] {
  if (Array.isArray(structuredWorkout)) return structuredWorkout
  if (
    structuredWorkout &&
    typeof structuredWorkout === 'object' &&
    Array.isArray(structuredWorkout.steps)
  ) {
    return structuredWorkout.steps
  }
  return []
}

/** The steps of a plan. One that is planned by distance alone gets the time it takes at its target. */
function getTimedPlanSteps(plan: any, refs: AnalysisRefs, workoutType?: string | null): any[] {
  const context = { refs, workoutType: plan?.type || workoutType }
  const addTime = (step: any): any => {
    if (!step || typeof step !== 'object') return step
    if (Array.isArray(step.steps) && step.steps.length > 0) {
      return { ...step, steps: step.steps.map(addTime) }
    }
    if (plannedStepDurationSeconds(step) > 0 || !(Number(step.distance) > 0)) return step
    return {
      ...step,
      durationSeconds: estimateDistanceStepSeconds(step, context),
      isTimeEstimated: true,
      isSpeedUnknown: targetDistanceStepSeconds(step, context) === null
    }
  }
  return expandWallRests(getStructuredSteps(plan?.structuredWorkout), {
    thresholdPace: refs.thresholdPace
  }).map(addTime)
}

function getTargetValue(target: any): number | null {
  if (!target || typeof target !== 'object') return null
  if (typeof target.value === 'number' && Number.isFinite(target.value)) return target.value
  if (
    target.range &&
    typeof target.range.start === 'number' &&
    typeof target.range.end === 'number' &&
    Number.isFinite(target.range.start) &&
    Number.isFinite(target.range.end)
  ) {
    return (target.range.start + target.range.end) / 2
  }
  return null
}

function hasPlannedMetricTarget(step: any, metric: PlannedStepMetric) {
  if (metric === 'rpe') return typeof step?.rpe === 'number'
  const target = metric === 'heartRate' ? step?.heartRate || step?.hr : step?.[metric]
  return Boolean(target && (typeof target.value === 'number' || target.range))
}

function normalizePlannedMetricOrder(
  metricOrder?: PlannedStepMetric[] | null
): PlannedStepMetric[] {
  const ordered: PlannedStepMetric[] = []
  for (const metric of metricOrder || parseLegacyLoadPreference(null)) {
    if (!ordered.includes(metric)) ordered.push(metric)
  }
  for (const metric of parseLegacyLoadPreference(null)) {
    if (!ordered.includes(metric)) ordered.push(metric)
  }
  return ordered
}

/**
 * `demotedMetrics` names the metrics this session's telemetry cannot support
 * (CW-397). It exists because `primaryTarget` short-circuits everything below it:
 * `normalizeStructuredWorkoutForPersistence` stamps that field onto every
 * structured workout the app writes, derived from the athlete's `loadPreference`,
 * so at the HR-first seeded default a step is labelled `heartRate` and scored on
 * HR no matter what the metric order says. Reordering alone therefore fixed
 * nothing for any plan the product actually produces -- only for legacy plans
 * written before `primaryTarget` existed.
 *
 * A demoted `primaryTarget` is skipped and the (already demoted) `metricOrder`
 * decides instead. A step whose only target is the demoted metric still resolves
 * to it via the loop, which is no worse than before. Callers that pass no
 * `demotedMetrics` keep the original short-circuit exactly.
 */
function resolvePlannedStepMetric(
  step: any,
  metricOrder?: PlannedStepMetric[] | null,
  demotedMetrics?: PlannedStepMetric[] | null
): FlattenedPlannedStep['metric'] {
  const currentPrimary = String(step?.primaryTarget || '')
  if (
    !demotedMetrics?.includes(currentPrimary as PlannedStepMetric) &&
    (['power', 'heartRate', 'pace', 'rpe'] as string[]).includes(currentPrimary) &&
    hasPlannedMetricTarget(step, currentPrimary as PlannedStepMetric)
  ) {
    return currentPrimary as FlattenedPlannedStep['metric']
  }

  for (const metric of normalizePlannedMetricOrder(metricOrder)) {
    if (hasPlannedMetricTarget(step, metric)) return metric
  }

  return null
}

function plannedMetricTarget(step: any, metric: FlattenedPlannedStep['metric']) {
  if (metric === 'heartRate')
    return withPlausibleHeartRateUnit(step.heartRate || step.hr, step.type)
  return metric ? step[metric] : null
}

function getPlannedStepIntensity(
  step: any,
  metric: FlattenedPlannedStep['metric'],
  refs: AnalysisRefs
): number | null {
  if (metric === 'power' || metric === 'pace' || metric === 'heartRate') {
    return toIntensityFactorFromTarget(plannedMetricTarget(step, metric), metric, refs)
  }
  if (metric === 'rpe' && typeof step.rpe === 'number') return clamp(step.rpe / 10, 0.3, 1.5)
  return null
}

/**
 * Types of the executable steps of a plan. Adherence and detection both use this, always
 * with the step's own primary metric, so that they cannot disagree about a step.
 */
function classifyPlannedSteps(steps: any[], refs: AnalysisRefs) {
  return resolvePlannedStepTypes(
    steps.map((step) => {
      const metric = resolvePlannedStepMetric(step)
      return {
        type: step.type,
        name: step.name,
        intensityFactor: getPlannedStepIntensity(step, metric, refs),
        durationSeconds: plannedStepDurationSeconds(step),
        metric,
        ramp: Boolean(step.ramp || plannedMetricTarget(step, metric)?.ramp === true)
      }
    })
  )
}

function flattenPlannedSteps(
  steps: any[],
  refs: AnalysisRefs,
  metricOrder?: PlannedStepMetric[] | null,
  demotedMetrics?: PlannedStepMetric[] | null
): FlattenedPlannedStep[] {
  const flattened: FlattenedPlannedStep[] = []
  const executableSteps = listExecutablePlannedSteps(steps).map(({ step }) => step)
  const types = classifyPlannedSteps(executableSteps, refs)

  for (const [index, step] of executableSteps.entries()) {
    const durationSeconds = plannedStepDurationSeconds(step)
    if (durationSeconds <= 0) continue

    const stepType = String(step.type || 'Interval')
    const normalizedType = stepType.toLowerCase()
    const metric = resolvePlannedStepMetric(step, metricOrder, demotedMetrics)
    const target = plannedMetricTarget(step, metric)
    const ramp = step.ramp || target?.ramp === true
    const targetValue = metric === 'rpe' ? Number(step.rpe) : getTargetValue(target)
    const intensityFactor = getPlannedStepIntensity(step, metric, refs)

    flattened.push({
      type: stepType,
      stepIndex: index,
      durationSeconds,
      ...(step.isTimeEstimated ? { distanceMeters: Number(step.distance) } : {}),
      metric,
      targetValue,
      targetUnits:
        String(target?.units || '')
          .trim()
          .toLowerCase() || null,
      targetRange: ramp ? undefined : target?.range,
      intensityFactor,
      cadence:
        typeof step.cadence === 'number' && Number.isFinite(step.cadence) ? step.cadence : null,
      ramp: Boolean(ramp || normalizedType.includes('warm') || normalizedType.includes('cool')),
      classification: (types[index] ?? 'WORK') === 'WORK' ? 'work' : 'recovery',
      ...(types[index] === 'WARMUP' &&
      normalizePlannedStepType({ type: step.type, name: step.name, intensityFactor }) === 'WORK'
        ? { isPriming: true }
        : {})
    })
  }

  return flattened
}

export function getRawIntervals(workout: any): any[] {
  const raw = workout?.rawJson as any
  if (Array.isArray(raw?.icu_intervals)) {
    return raw.icu_intervals.map((interval: any) => ({
      ...interval,
      end_index: toInclusiveProviderEndIndex(interval?.start_index, interval?.end_index)
    }))
  }
  if (Array.isArray(raw?.intervals)) return raw.intervals
  return []
}

/**
 * Provider-synced laps come with unreliable type labels (Intervals.icu marks
 * nearly everything `WORK`), so re-derive them from the session's own intensity
 * profile before they reach adherence facts or the AI prompt.
 */
function mapProviderIntervalsToActual(
  intervals: any[],
  workoutType: string | null | undefined
): ActualInterval[] {
  const resolvedTypes = resolveProviderIntervalTypes(
    intervals.map((interval) => ({
      type: interval?.type,
      intensity: Number(interval?.intensity),
      avgPower: Number(interval?.average_watts ?? interval?.avg_power),
      avgSpeed: Number(interval?.average_speed ?? interval?.avg_pace)
    })),
    { speedShowsEffort: speedShowsEffort(workoutType) }
  )
  return mapIntervalsToActual(
    intervals.map((interval, index) => ({ ...interval, type: resolvedTypes[index] }))
  )
}

/**
 * Normalise a source interval's intensity onto ONE documented scale: an
 * intensity factor (fraction of threshold, ~0.3–1.5).
 *
 * Provider laps keep Intervals.icu's `icu_intervals[].intensity` verbatim off
 * `rawJson`, and that field is a PERCENTAGE of threshold (e.g. `101` for a lap
 * ridden at 101% of FTP). The planned side of adherence is an intensity factor
 * (`toIntensityFactorFromTarget`, and `rpe / 10` for RPE steps), so the two
 * only compare if the provider percentage is divided by 100 first.
 *
 * The `> 5` heuristic is the same one the activity-level sync already applies
 * (`normalizeIntensityValue` in `services/intervalsService.ts`): no lap sits at
 * 500% of threshold, and no lap is meaningfully described as 5% of it, so the
 * gap is unambiguous. Values already on the factor scale (older fixtures,
 * providers that hand us a ratio) pass through untouched.
 *
 * Engine-detected intervals (`detectIntervals`) carry no intensity field at
 * all, so they stay `null` — there is no second unit to reconcile.
 *
 * Non-numeric input is rejected BEFORE coercion rather than after, because
 * `Number(null)`, `Number('')` and `Number(false)` are all a perfectly finite
 * `0` that `Number.isFinite` waves through (the same trap `medianOf` guards
 * against, CW-396). A fabricated `0` is not merely a wrong number here: it is
 * an intensity signal where the provider stated there is none, and
 * `getActualHardRepeats` reads `intensity !== null` as "this lap has a usable
 * intensity" before falling back to average power. So a lap the provider sent
 * as an explicit `intensity: null` could never be a hard repeat no matter how
 * many watts it carried, while an ABSENT field (`Number(undefined)` is `NaN`)
 * behaved correctly — an asymmetry with no defensible meaning (CW-439).
 */
export function toIntervalIntensityFactor(value: unknown): number | null {
  // A numeric string is accepted because fixtures and looser providers send
  // one; everything else (null, undefined, '', booleans, objects) is "no
  // intensity", not zero intensity.
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN
  if (!Number.isFinite(numeric)) return null
  return numeric > 5 ? numeric / 100 : numeric
}

/** A stream offset, or `null` when the source carries no usable one. */
function toSampleIndex(value: unknown): number | null {
  if (value == null || (typeof value === 'string' && !value.trim())) return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) return null
  return Math.floor(numeric)
}

/** How long a lap or a detected interval took without its pauses, 0 when it does not say. */
export function intervalMovingSeconds(interval: any): number {
  const known = [
    interval?.moving_time,
    interval?.moving_duration,
    interval?.elapsed_time,
    interval?.duration,
    interval?.durationSeconds
  ]
  return Number(known.find((seconds) => seconds != null)) || 0
}

/** Factor from the cadence of the intervals to the canonical convention, one for the recording. */
export function getIntervalCadenceScale(workout: any, intervals: ActualInterval[]): 1 | 2 {
  return getLapCadenceScale(
    workout?.streams?.cadence,
    intervals.map(({ avgCadence }) => avgCadence),
    workout?.type
  )
}

function mapIntervalsToActual(intervals: any[]): ActualInterval[] {
  const hasPower = intervals.some((i) => (i?.average_watts ?? i?.avg_power) > 0)
  return intervals
    .map((interval) => {
      const type = String(interval?.type || 'INTERVAL')
      const lower = type.toLowerCase()
      const classification = PROVIDER_RECOVERY_TOKENS.some((token) => lower.includes(token))
        ? ('recovery' as const)
        : ('work' as const)
      const watts = interval?.average_watts ?? interval?.avg_power
      const plannedStepIndex = /^step-(\d+)$/.exec(String(interval?.planned_step_id ?? ''))?.[1]
      return {
        type,
        durationSeconds: intervalMovingSeconds(interval),
        ...(Number(interval?.distance) > 0 ? { distanceMeters: Number(interval.distance) } : {}),
        avgPower: hasPower && watts === 0 ? 0 : positiveOrNull(Number(watts)),
        avgHr: positiveOrNull(Number(interval?.average_heartrate ?? interval?.avg_heartrate)),
        avgSpeed: positiveOrNull(Number(interval?.average_speed ?? interval?.avg_pace)),
        avgCadence: positiveOrNull(Number(interval?.average_cadence ?? interval?.avg_cadence)),
        intensity: toIntervalIntensityFactor(interval?.intensity),
        matchScore: Number.isFinite(Number(interval?.match_score))
          ? Number(interval.match_score)
          : null,
        confidence: Number.isFinite(
          Number(interval?.detection_confidence ?? interval?.classification_confidence)
        )
          ? Number(interval?.detection_confidence ?? interval?.classification_confidence)
          : null,
        ambiguityNote:
          typeof interval?.ambiguity_note === 'string' ? String(interval.ambiguity_note) : null,
        classification,
        startIndex: toSampleIndex(interval?.start_index),
        endIndex: toSampleIndex(interval?.end_index),
        ...(plannedStepIndex ? { plannedStepIndex: Number(plannedStepIndex) } : {})
      }
    })
    .filter((interval) => interval.durationSeconds > 0)
}

/**
 * Flatten a structured workout into the shape `detectIntervals` consumes.
 *
 * `refs` must be the athlete's resolved references (`resolveAnalysisRefs`), NOT
 * a zeroed placeholder: they are what turns an ABSOLUTE target (watts, bpm,
 * m/s) into an intensity factor, and that intensity factor is the sole input to
 * the RECOVERY -> WORK promotion below. With zeroed refs an absolute target
 * yields null or a clamped guess, so a plan whose "recovery" steps are actually
 * work-intensity was segmented as recovery and the resulting facts described the
 * wrong session shape (CW-402). Callers without references may still pass a
 * zeroed refs object: the promotion then simply cannot fire, which is the
 * pre-fix behaviour.
 *
 * This is also the ONLY place in the detection pipeline that classifies a step:
 * it is the last layer that can resolve an intensity factor, so it runs the
 * shared `resolvePlannedStepTypes` with the name AND that intensity factor and
 * emits a resolved type. `flattenPlannedStepsForDetection` downstream then
 * takes that type as the answer instead of re-deriving it from the free-text
 * name, which is what used to undo the promotion (CW-414).
 */
function toDetectionPlannedSteps(
  steps: any[],
  refs: AnalysisRefs
): Array<{
  name?: string
  durationSeconds?: number
  duration?: number
  type?: string
  power?: { value?: number; range?: { start: number; end: number } }
  heartRate?: { value?: number; range?: { start: number; end: number } }
  pace?: { value?: number; range?: { start: number; end: number } }
  cadence?: number
  ramp?: boolean
}> {
  const planned: Array<{
    name?: string
    durationSeconds?: number
    duration?: number
    type?: string
    power?: { value?: number; range?: { start: number; end: number } }
    heartRate?: { value?: number; range?: { start: number; end: number } }
    pace?: { value?: number; range?: { start: number; end: number } }
    cadence?: number
    ramp?: boolean
  }> = []

  const executableSteps = listExecutablePlannedSteps(steps).map(({ step }) => step)
  // One rule for both sides of the analysis: the RECOVERY -> WORK promotion of CW-402, the
  // name demotion of CW-414 and the easy steps between harder ones of CW-1182.
  const types = classifyPlannedSteps(executableSteps, refs)

  for (const [index, step] of executableSteps.entries()) {
    const seconds = plannedStepDurationSeconds(step) || undefined
    planned.push({
      name: step.name,
      durationSeconds: seconds,
      duration: seconds,
      type: types[index],
      power: step.power,
      heartRate: plannedMetricTarget(step, 'heartRate'),
      pace: step.pace,
      cadence:
        typeof step.cadence === 'number' && Number.isFinite(step.cadence)
          ? step.cadence
          : undefined,
      ramp: Boolean(
        step.ramp || plannedMetricTarget(step, resolvePlannedStepMetric(step))?.ramp === true
      )
    })
  }

  return planned
}

function resolveComparableTargetBounds(
  planned: FlattenedPlannedStep,
  refs: AnalysisRefs
): { start: number; end: number } | null {
  const { targetRange, targetUnits, targetValue, metric } = planned
  if (targetUnits?.includes('zone') && targetValue !== null) {
    const zones =
      metric === 'power' ? refs.powerZones : metric === 'heartRate' ? refs.hrZones : refs.paceZones
    const from = targetRange?.start ?? targetValue
    const to = targetRange?.end ?? targetValue
    const start = zones?.[Math.round(Math.min(from, to)) - 1]?.min
    const end = zones?.[Math.round(Math.max(from, to)) - 1]?.max
    if (start == null || end == null || !Number.isFinite(+start) || !Number.isFinite(+end))
      return null
    return { start: +start, end: +end }
  }
  if (!targetRange || targetRange.start === targetRange.end) return null
  const a = resolveComparableTargetValue(planned, refs, targetRange.start)
  const b = resolveComparableTargetValue(planned, refs, targetRange.end)
  return a === null || b === null ? null : { start: Math.min(a, b), end: Math.max(a, b) }
}

export { isLegacyPaceSpeed }

function resolveComparableTargetValue(
  planned: FlattenedPlannedStep,
  refs: AnalysisRefs,
  value = planned.targetValue
): number | null {
  const { metric, targetUnits: units } = planned
  if (metric === 'rpe') return planned.intensityFactor
  if (value === null || !Number.isFinite(value) || units?.includes('zone')) return null
  // Intensity factors are capped for load estimation. Adherence needs the actual prescription.
  const share = value > 2 ? value / 100 : value
  if (metric === 'power') {
    if ((units && /^(w|watts?|power)$/.test(units)) || (!units && value > 2)) return value
    const ftp = refs.plannedFtp || refs.ftp
    return ftp > 0 ? share * ftp : null
  }
  if (metric === 'heartRate') {
    if (units === 'bpm' || (!units && value > 2)) return value
    const reference = isMaxHeartRateUnit(units) ? refs.maxHr : refs.lthr
    return reference > 0 ? share * reference : null
  }
  if (metric === 'pace') {
    if (isLegacyPaceSpeed(value, units)) return value
    const absolute = paceToMps(value, units)
    if (absolute !== null) return absolute
    if (
      units &&
      !['pace', '%pace', '%', 'threshold_pace', 'percentpace', 'relative', 'pct'].includes(units)
    )
      return null
    return refs.thresholdPace > 0 ? share * refs.thresholdPace : null
  }
  return null
}

/**
 * The steps of a plan one after the other, repeats written out, with the middle of the power target
 * in watts. Null for a step without a power target.
 */
export function getPlannedPowerSteps(plannedWorkout: any, refs: AnalysisRefs) {
  const steps = listExecutablePlannedSteps(
    getStructuredSteps(plannedWorkout?.structuredWorkout)
  ).map(({ step }) => step)
  const types = classifyPlannedSteps(steps, refs)

  return steps.flatMap((step, index) => {
    const durationSeconds = plannedStepDurationSeconds(step)
    if (durationSeconds <= 0) return []
    const target = {
      metric: 'power',
      targetValue: getTargetValue(step.power),
      targetRange: step.power?.range,
      targetUnits:
        String(step.power?.units || '')
          .trim()
          .toLowerCase() || null
    } as FlattenedPlannedStep
    const bounds = resolveComparableTargetBounds(target, refs)
    const watts = bounds
      ? (bounds.start + bounds.end) / 2
      : resolveComparableTargetValue(target, refs)
    return {
      type: types[index] ?? 'WORK',
      label: step.name as string | undefined,
      durationSeconds,
      watts: watts === null ? null : Math.round(watts)
    }
  })
}

/**
 * The engine's segmentation of a workout, in the shape `detectIntervals` returns it.
 *
 * `metric` is the stream the segmentation was actually derived from, so a caller
 * can report provenance without re-deriving the choice (the endpoint's
 * `autoDetectionMetric`). It is `null` exactly when no stream qualified and
 * `intervals` is empty.
 */
export type DetectedIntervalCandidate = {
  metric: 'power' | 'pace' | 'heartrate' | null
  intervals: Interval[]
}

/**
 * Build the engine's detected-interval candidate for a workout — the ONE
 * implementation of that choice (CW-434).
 *
 * Before this existed, `server/api/workouts/[id]/intervals.get.ts` rebuilt the
 * candidate itself with a different rule (watts first regardless of sport, a raw
 * `type === 'Run' || 'Swim'` string match, and no stream-length check), while the
 * facts layer built its own. CW-430 then had the endpoint ask the facts layer
 * WHICH source wins — so the arbitration returned a verdict about one set of
 * intervals and the chart rendered another. Both sides now call this.
 *
 * Metric priority, and why:
 *
 * 1. **Pace for the run and non-impact-cardio families.** For runs this is the
 *    facts layer's long-standing rule and is deliberately canonical: CW-384 and
 *    CW-401 invested specifically in run pace-detection quality, and pace — not
 *    power — is what a run's structure is prescribed in. Swim/ski/row are in the
 *    same clause because velocity is their intensity metric too, and because the
 *    endpoint already segmented swims on pace; leaving them out would have
 *    dropped those charts to HR.
 * 2. **Power**, for everything with a usable watts stream (the ride population).
 * 3. **Heart rate**, as the last resort.
 *
 * Every branch requires `stream.length === time.length`. `detectIntervals` rejects
 * mismatched arrays anyway (returning `[]`), so a looser check does not rescue a
 * ragged file — it only makes the two sides disagree about which metric was
 * *attempted*, and hides the fact that nothing was detected behind a confident
 * `detectionMetric`. Falling through to the next metric is strictly better. The same goes for
 * a stream of zeros, which is a sensor without readings.
 *
 * Family resolution goes through `getWorkoutFamily`, so `VirtualRun`, `TrailRun`
 * and `Treadmill` are runs here exactly as they are everywhere else.
 *
 * Power is smoothed over 30 seconds, more than the engine's default, because it is
 * the noisiest metric. The window has to be centred: with an average of the PREVIOUS
 * 30 seconds each rep was found 7-20 seconds late and its average included the
 * recovery after it (CW-587).
 */
export function buildDetectedIntervalCandidate(
  workout: any,
  plannedWorkout?: any,
  refsInput?: AnalysisRefs
): DetectedIntervalCandidate {
  const refs = resolveAnalysisRefs(workout, refsInput)
  const time = asNumberArray(workout?.streams?.time)
  const power = asNumberArray(workout?.streams?.watts)
  const velocity = asNumberArray(workout?.streams?.velocity)
  const hr = asNumberArray(workout?.streams?.heartrate)
  const cadenceValues = asNumberArray(workout?.streams?.cadence)
  const cadence = hasReadings(cadenceValues) ? cadenceValues : undefined
  const family = getWorkoutFamily(workout?.type)
  // The plan has to go through `toDetectionPlannedSteps` — that is what applies the
  // CW-402 RECOVERY -> WORK promotion for absolute targets and the `hr` / `duration_s`
  // key aliases. The endpoint used to hand `structuredWorkout.steps` to the engine raw
  // and silently missed all three (CW-435, folded into CW-434).
  const timedSteps = getTimedPlanSteps(
    plannedWorkout?.structuredWorkout ? plannedWorkout : workout?.plannedWorkout,
    refs,
    workout?.type
  )
  const plannedSteps = toDetectionPlannedSteps(timedSteps, refs)
  // By pace or heart rate, a step of unknown length before the last one would put the later steps in
  // the wrong place. By power the efforts are found around the estimated times, and without the plan
  // sweet spot intervals would melt together with their recoveries.
  const isPlaceable = !listExecutablePlannedSteps(timedSteps)
    .slice(0, -1)
    .some(({ step }) => step.isSpeedUnknown)
  const placeableSteps = isPlaceable ? plannedSteps : []

  // Pace leads for runs — the CW-434 decision — and for swims, which the intervals
  // endpoint has always segmented on velocity. Deliberately NOT the whole
  // `nonimpact_cardio` family: that also holds ski and row, which the endpoint left
  // on the power/HR order. Their speed is terrain- and condition-confounded much
  // like cycling, and moving them was not part of the decision this change records.
  // Widen only with evidence.
  const isSwim = String(workout?.type || '')
    .toLowerCase()
    .includes('swim')
  const paceFirstFamily = family === 'run' || isSwim

  if (
    time.length > 0 &&
    velocity.length === time.length &&
    hasReadings(velocity) &&
    paceFirstFamily
  ) {
    // Threshold pace is stored in m/s (same convention as calculatePaceZones), so it can be
    // handed to the detection engine directly as the work/recovery reference.
    const thresholdPace = Number(refs.thresholdPace || 0) || undefined
    return {
      metric: 'pace',
      intervals: detectIntervals(
        time,
        velocity,
        'pace',
        thresholdPace,
        placeableSteps,
        undefined,
        cadence
      )
    }
  }

  if (time.length > 0 && power.length === time.length && hasReadings(power)) {
    return {
      metric: 'power',
      intervals: detectIntervals(
        time,
        power,
        'power',
        Number(refs.ftp || workout?.ftp || 0) || undefined,
        plannedSteps,
        smoothData(power, POWER_SMOOTHING_SAMPLES),
        cadence
      )
    }
  }

  if (time.length > 0 && hr.length === time.length && hasReadings(hr)) {
    // Profile-sourced reference, taken from the resolved analysis refs
    // (sportSettings, then the user record) rather than off the workout object,
    // which carries no user/sportSettings relation in the analysis path. This
    // workout's own max HR is only an explicit last-resort fallback — a bar
    // derived from it is self-referential and drifts session to session.
    const hrWorkThreshold = resolveHrWorkThreshold({
      lthr: refs.lthr,
      maxHr: refs.maxHr,
      sessionMaxHr: workout?.maxHr
    })
    return {
      metric: 'heartrate',
      intervals: detectIntervals(
        time,
        hr,
        'heartrate',
        hrWorkThreshold,
        placeableSteps,
        undefined,
        cadence,
        // Zone reference, kept separate from the work bar above (CW-400).
        { lthr: refs.lthr, maxHr: refs.maxHr }
      )
    }
  }

  return { metric: null, intervals: [] }
}

function buildDetectedIntervals(
  workout: any,
  plannedWorkout?: any,
  refsInput?: AnalysisRefs
): ActualInterval[] {
  // `start_index`/`end_index` survive the mapping so rep-scoped signals can look
  // inside a rep (CW-393).
  return mapIntervalsToActual(
    buildDetectedIntervalCandidate(workout, plannedWorkout, refsInput).intervals
  )
}

/**
 * One planned step and the actual segment it was executed as.
 *
 * `actual === null` means the alignment found no counterpart for this planned
 * step at all — the athlete's file contains no segment that belongs to it.
 * That is deliberately distinct from "there is a segment but it carries no
 * comparable measurement", which callers detect from the segment itself.
 */
export type PlannedActualPair = {
  planned: FlattenedPlannedStep
  /** Index into the planned step list that was passed in. */
  plannedIndex: number
  actual: ActualInterval | null
  /** Index into `PlannedActualAlignment.actualSegments`, not into the caller's raw list. */
  actualIndex: number | null
}

export type PlannedActualAlignment = {
  /** Exactly one entry per planned step, in plan order. */
  pairs: PlannedActualPair[]
  /**
   * Actual segments no planned step claimed: extra laps, mid-step lap presses,
   * an unplanned extra rep. Indices refer to `actualSegments`.
   */
  extraActual: Array<{ actual: ActualInterval; actualIndex: number }>
  /**
   * The actual list the alignment actually worked on: the caller's list minus
   * the stub segments dropped by `dropStubSegments`. Callers that need counts
   * or terminal-segment checks should use this rather than their raw input, so
   * a 3-second lap fragment cannot masquerade as a rep.
   */
  actualSegments: ActualInterval[]
  /** How many stub segments were dropped before pairing. */
  droppedStubs: number
}

/**
 * Longest a segment can be and still be treated as a lap-button artefact rather
 * than something the athlete executed.
 *
 * Provider files routinely end with a 1-6 second fragment (the athlete pressing
 * lap/stop, an auto-lap firing at the finish, a device split). Both reference
 * workouts on CW-386 end in one. Fifteen seconds is the shortest step that
 * appears in real prescriptions - 15s microbursts and strides are common, 10s
 * ones are not - so a segment shorter than that is far more likely to be an
 * artefact than a prescribed effort. The bar is lowered further when the plan
 * itself asks for something shorter, so a 10-second sprint session still
 * matches its own reps.
 */
const STUB_SEGMENT_MAX_SECONDS = 15
/** The time between the first and last sample of an effort is less than its full length. */
const STUB_SEGMENT_PLANNED_SHARE = 0.65

function dropStubSegments(
  actualIntervals: ActualInterval[],
  plannedSteps: FlattenedPlannedStep[]
): ActualInterval[] {
  const shortestPlanned = plannedSteps.reduce(
    (shortest, step) =>
      step.durationSeconds > 0 ? Math.min(shortest, step.durationSeconds) : shortest,
    Number.POSITIVE_INFINITY
  )
  const threshold = Math.min(STUB_SEGMENT_MAX_SECONDS, shortestPlanned * STUB_SEGMENT_PLANNED_SHARE)
  const kept = actualIntervals.filter((interval) => interval.durationSeconds >= threshold)
  // Never let the filter empty the list: a session made entirely of very short
  // segments is a segmentation problem, not a reason to report no execution.
  return kept.length > 0 ? kept : actualIntervals
}

function isSameKind(planned: FlattenedPlannedStep, actual: ActualInterval): boolean {
  return Boolean(planned.isPriming) || planned.classification === actual.classification
}

/** The lengths of a step and a segment to compare: metres for a step planned by distance, else seconds. */
function comparableLengths(
  planned: FlattenedPlannedStep,
  actual: ActualInterval
): [planned: number, actual: number] {
  const covered = actual.distanceMeters ?? (actual.avgSpeed ?? 0) * actual.durationSeconds
  return planned.distanceMeters && covered > 0
    ? [planned.distanceMeters, covered]
    : [planned.durationSeconds, actual.durationSeconds]
}

function lengthSimilarity(planned: FlattenedPlannedStep, actual: ActualInterval): number {
  const lengths = comparableLengths(planned, actual)
  const longest = Math.max(...lengths)
  return longest > 0 ? Math.min(...lengths) / longest : 0
}

/**
 * How well one planned step and one actual segment go together. Positive means
 * pairing them is better than leaving both unpaired.
 *
 * Classification dominates - a work rep must never be scored against a recovery
 * lap - and length breaks the ties between candidate reps.
 */
function scorePlannedActualAffinity(planned: FlattenedPlannedStep, actual: ActualInterval): number {
  const classificationScore = isSameKind(planned, actual) ? 1 : -1.5
  const durationRatio = lengthSimilarity(planned, actual)
  // Without this a skipped interval would be taken for the last one of the same length
  const detectedAsStep =
    planned.stepIndex !== undefined && planned.stepIndex === actual.plannedStepIndex ? 0.3 : 0
  // Centred on 0.5 so a same-classification pair with wildly different
  // durations is still worth making, while a cross-classification pair is not.
  return classificationScore + (durationRatio - 0.5) + detectedAsStep
}

/**
 * Cost of leaving a planned step or an actual segment unpaired. Two gaps
 * (-0.7) must be cheaper than forcing a work step onto a recovery lap (-1.0)
 * and dearer than any same-classification pairing (>= +0.1), which is what
 * keeps rep N against rep N when the actual list has extra or missing segments.
 */
const ALIGNMENT_GAP_PENALTY = -0.35

/**
 * Align a plan's steps to the segments the athlete actually executed.
 *
 * Pairing by array index breaks on the first structural mismatch: one extra
 * lap, one missing rep or one stub fragment shifts every later comparison, so
 * the athlete gets scored against the wrong step from that point on (CW-386).
 *
 * This is a Needleman-Wunsch global alignment over the two sequences, keyed on
 * classification plus duration, with a fixed gap penalty. It is O(n*m) in a
 * space where both sides are tens of entries, it preserves order (rep 3 can
 * never be matched before rep 2), and unlike a forward greedy scan it can pay
 * for a local mismatch to keep the rest of the sequence aligned.
 *
 * This is the one alignment used by adherence scoring and by source
 * arbitration; new consumers should call it rather than re-pairing by index.
 */
export function alignPlannedToActualIntervals(
  plannedSteps: FlattenedPlannedStep[],
  actualIntervals: ActualInterval[]
): PlannedActualAlignment {
  const actualSegments = dropStubSegments(actualIntervals, plannedSteps)
  const droppedStubs = actualIntervals.length - actualSegments.length

  const emptyResult = (): PlannedActualAlignment => ({
    pairs: plannedSteps.map((planned, plannedIndex) => ({
      planned,
      plannedIndex,
      actual: null,
      actualIndex: null
    })),
    extraActual: actualSegments.map((actual, actualIndex) => ({ actual, actualIndex })),
    actualSegments,
    droppedStubs
  })

  if (plannedSteps.length === 0 || actualSegments.length === 0) return emptyResult()

  const plannedCount = plannedSteps.length
  const actualCount = actualSegments.length

  // score[i][j] = best score for aligning the first i planned steps with the
  // first j actual segments.
  const score: number[][] = Array.from({ length: plannedCount + 1 }, () =>
    new Array<number>(actualCount + 1).fill(0)
  )
  for (let i = 1; i <= plannedCount; i++) score[i]![0] = i * ALIGNMENT_GAP_PENALTY
  for (let j = 1; j <= actualCount; j++) score[0]![j] = j * ALIGNMENT_GAP_PENALTY

  for (let i = 1; i <= plannedCount; i++) {
    for (let j = 1; j <= actualCount; j++) {
      const pairScore =
        score[i - 1]![j - 1]! +
        scorePlannedActualAffinity(plannedSteps[i - 1]!, actualSegments[j - 1]!)
      const skipPlanned = score[i - 1]![j]! + ALIGNMENT_GAP_PENALTY
      const skipActual = score[i]![j - 1]! + ALIGNMENT_GAP_PENALTY
      score[i]![j] = Math.max(pairScore, skipPlanned, skipActual)
    }
  }

  const pairs: PlannedActualPair[] = plannedSteps.map((planned, plannedIndex) => ({
    planned,
    plannedIndex,
    actual: null,
    actualIndex: null
  }))
  const claimedActual = new Array<boolean>(actualCount).fill(false)

  // Traceback. Where several alignments score identically - four interchangeable
  // reps against three executed ones, one planned warmup against two warmup laps
  // - the tie is broken in favour of putting the gaps at the END of the
  // sequence, which is why the gap branches are tested before the pairing one on
  // a walk backwards. An athlete who cuts a session short drops the last rep,
  // not the first, and an extra lap is far more often a trailing fragment than a
  // sign that rep 1 never happened.
  let i = plannedCount
  let j = actualCount
  while (i > 0 && j > 0) {
    const pairScore =
      score[i - 1]![j - 1]! +
      scorePlannedActualAffinity(plannedSteps[i - 1]!, actualSegments[j - 1]!)
    if (score[i]![j] === score[i - 1]![j]! + ALIGNMENT_GAP_PENALTY) {
      i--
    } else if (score[i]![j] === score[i]![j - 1]! + ALIGNMENT_GAP_PENALTY) {
      j--
    } else if (score[i]![j] === pairScore) {
      pairs[i - 1]!.actual = actualSegments[j - 1]!
      pairs[i - 1]!.actualIndex = j - 1
      claimedActual[j - 1] = true
      i--
      j--
    } else {
      // Unreachable: score[i][j] is the max of exactly these three moves.
      i--
      j--
    }
  }

  const extraActual = actualSegments
    .map((actual, actualIndex) => ({ actual, actualIndex }))
    .filter(({ actualIndex }) => !claimedActual[actualIndex])

  return { pairs, extraActual, actualSegments, droppedStubs }
}

function scoreIntervalStructure(
  actualIntervals: ActualInterval[],
  plannedSteps: FlattenedPlannedStep[],
  refs: AnalysisRefs
): number {
  if (actualIntervals.length === 0) return 0

  const alignment = alignPlannedToActualIntervals(plannedSteps, actualIntervals)
  let score = 0

  for (const pair of alignment.pairs) {
    const planned = pair.planned
    const actual = pair.actual
    // Unpaired planned steps are charged below, once, as a structure penalty.
    if (!actual) continue
    score += isSameKind(planned, actual) ? 1.5 : -1

    const durationRatio = lengthSimilarity(planned, actual)
    score += durationRatio

    if (planned.metric === 'power' && actual.avgPower !== null && actual.avgPower > 0) {
      const bounds = resolveComparableTargetBounds(planned, refs)
      const target = resolveComparableTargetValue(planned, refs)
      if (bounds && actual.avgPower >= bounds.start && actual.avgPower <= bounds.end) {
        score += 0.8
      } else if (target !== null && target > 0) {
        const delta = Math.abs(actual.avgPower - target) / Math.max(1, target)
        score += Math.max(0, 1 - delta) * 0.8
      }
    }

    if (planned.metric === 'heartRate' && actual.avgHr !== null) {
      const bounds = resolveComparableTargetBounds(planned, refs)
      const target = resolveComparableTargetValue(planned, refs)
      if (bounds && actual.avgHr >= bounds.start && actual.avgHr <= bounds.end) {
        score += 0.6
      } else if (target !== null && target > 0) {
        const delta = Math.abs(actual.avgHr - target) / Math.max(1, target)
        score += Math.max(0, 1 - delta * 3) * 0.6
      }
    }

    if (planned.metric === 'pace' && actual.avgSpeed !== null) {
      const bounds = resolveComparableTargetBounds(planned, refs)
      const target = resolveComparableTargetValue(planned, refs)
      if (bounds && actual.avgSpeed >= bounds.start && actual.avgSpeed <= bounds.end) {
        score += 0.6
      } else if (target !== null && target > 0) {
        const delta = Math.abs(actual.avgSpeed - target) / Math.max(0.1, target)
        score += Math.max(0, 1 - delta * 4) * 0.6
      }
    }

    if (planned.cadence !== null && actual.avgCadence !== null) {
      const cadenceTolerance = planned.ramp ? 8 : 5
      score +=
        Math.max(0, 1 - Math.abs(actual.avgCadence - planned.cadence) / (cadenceTolerance * 2)) *
        0.8
    }

    if (actual.matchScore !== null) score += actual.matchScore * 0.6
    if (actual.confidence !== null) score += actual.confidence * 0.5
  }

  // Structure penalty, now counted from the alignment itself: every planned
  // step that found no counterpart and every actual segment nothing claimed.
  // Dropped stubs are deliberately not charged - they are device noise, not a
  // structural difference between the two candidate segmentations.
  const unpairedPlanned = alignment.pairs.filter((pair) => pair.actual === null).length
  score -= (unpairedPlanned + alignment.extraActual.length) * 0.8

  const comparableActual = alignment.actualSegments
  const plannedTerminalRecovery = plannedSteps.at(-2)?.classification === 'recovery'
  const actualTerminalRecovery = comparableActual.at(-2)?.classification === 'recovery'
  const actualEndsWithCooldown = comparableActual.at(-1)?.type === 'COOLDOWN'
  if (plannedTerminalRecovery && actualEndsWithCooldown && !actualTerminalRecovery) {
    score -= 2.25
  }

  return round(score, 2) || 0
}

function getPlannedHardRepeats(plannedSteps: FlattenedPlannedStep[], refs: AnalysisRefs) {
  return plannedSteps.filter((step) => {
    if (step.classification !== 'work') return false
    if (step.intensityFactor !== null) return step.intensityFactor >= 0.95
    if (step.metric === 'power' && step.targetValue !== null && refs.ftp > 0) {
      const watts = step.targetValue <= 2 ? step.targetValue * refs.ftp : step.targetValue
      return watts >= refs.ftp * 0.95
    }
    return false
  })
}

function getActualHardRepeats(actualIntervals: ActualInterval[], refs: AnalysisRefs) {
  return actualIntervals.filter((interval) => {
    if (interval.classification !== 'work') return false
    // `intensity` is an intensity factor, so 0.95 is 95% of threshold.
    if (interval.intensity !== null) return interval.intensity >= 0.95
    if (interval.avgPower !== null && refs.ftp > 0) return interval.avgPower >= refs.ftp * 0.95
    return false
  })
}

function scoreHardRepeatDurationAccuracy(
  actualIntervals: ActualInterval[],
  plannedSteps: FlattenedPlannedStep[],
  refs: AnalysisRefs
): number | null {
  const plannedHard = getPlannedHardRepeats(plannedSteps, refs)
  const actualHard = getActualHardRepeats(actualIntervals, refs)

  if (plannedHard.length < 2 || actualHard.length === 0) return null

  const pairs = Math.min(plannedHard.length, actualHard.length)
  if (pairs === 0) return null

  let score = 0
  for (let index = 0; index < pairs; index++) {
    const planned = plannedHard[index]!
    const actual = actualHard[index]!
    const durationRatio = lengthSimilarity(planned, actual)
    score += durationRatio * 3

    if (
      planned.metric === 'power' &&
      planned.targetValue !== null &&
      actual.avgPower !== null &&
      refs.ftp > 0
    ) {
      const targetPower =
        planned.targetValue <= 2
          ? planned.targetValue * (refs.plannedFtp || refs.ftp)
          : planned.targetValue
      const delta = Math.abs(actual.avgPower - targetPower) / Math.max(1, targetPower)
      score += Math.max(0, 1 - delta * 2)
    }
  }

  score -= Math.abs(plannedHard.length - actualHard.length) * 0.5
  return round(score / pairs, 3)
}

function chooseActualIntervalsSource(
  rawActual: ActualInterval[],
  detectedActual: ActualInterval[],
  plannedSteps: FlattenedPlannedStep[],
  refs: AnalysisRefs
): 'raw' | 'detected' {
  const rawHardRepeatScore = scoreHardRepeatDurationAccuracy(rawActual, plannedSteps, refs)
  const detectedHardRepeatScore = scoreHardRepeatDurationAccuracy(
    detectedActual,
    plannedSteps,
    refs
  )

  if (rawHardRepeatScore !== null && detectedHardRepeatScore !== null) {
    const hardRepeatDelta = rawHardRepeatScore - detectedHardRepeatScore
    if (Math.abs(hardRepeatDelta) >= 0.08) {
      return hardRepeatDelta > 0 ? 'raw' : 'detected'
    }
  }

  const rawScore = scoreIntervalStructure(rawActual, plannedSteps, refs)
  const detectedScore = scoreIntervalStructure(detectedActual, plannedSteps, refs)

  return detectedScore >= rawScore ? 'detected' : 'raw'
}

function hasTerminalRecoveryPhase(
  workout: any,
  plannedWorkout: any,
  refs: AnalysisRefs,
  actualIntervals: ActualInterval[]
): boolean {
  const plannedSteps = flattenPlannedSteps(
    getTimedPlanSteps(plannedWorkout, refs, workout?.type),
    refs
  )
  const lastPlannedStep = plannedSteps.at(-1)
  if (lastPlannedStep?.classification === 'recovery' && lastPlannedStep.durationSeconds >= 120) {
    return true
  }

  const lastActualInterval = actualIntervals.at(-1)
  return Boolean(
    lastActualInterval?.classification === 'recovery' &&
    (lastActualInterval.durationSeconds || 0) >= 120
  )
}

export function getPlannedWorkIntervalsForAnalysis(
  plannedWorkout: any,
  refs: AnalysisRefs
): FlattenedPlannedStep[] {
  const steps = getTimedPlanSteps(plannedWorkout, refs)
  return flattenPlannedSteps(steps, refs).filter((s) => s.classification === 'work')
}

export function getActualIntervalsForAnalysis(
  workout: any,
  plannedWorkout?: any,
  refs?: AnalysisRefs
): ActualIntervalForAnalysis[] {
  return resolveActualIntervals(workout, plannedWorkout, refs).intervals
}

export function getActualIntervalsSourceForAnalysis(
  workout: any,
  plannedWorkout?: any,
  refsInput?: AnalysisRefs,
  /** What `buildDetectedIntervalCandidate` found, when the caller already has it. */
  detected?: Interval[]
): 'raw' | 'detected' | 'none' {
  return resolveActualIntervals(workout, plannedWorkout, refsInput, detected).source
}

export function resolveActualIntervals(
  workout: any,
  plannedWorkout?: any,
  refsInput?: AnalysisRefs,
  detected?: Interval[]
): { intervals: ActualInterval[]; source: 'raw' | 'detected' | 'none' } {
  const refs = resolveAnalysisRefs(workout, refsInput)
  const rawIntervals = getRawIntervals(workout)
  const rawActual = mapProviderIntervalsToActual(rawIntervals, workout?.type)
  const detectedActual = detected
    ? mapIntervalsToActual(detected)
    : buildDetectedIntervals(workout, plannedWorkout, refs)

  if (rawActual.length === 0)
    return { intervals: detectedActual, source: detectedActual.length ? 'detected' : 'none' }
  if (detectedActual.length === 0) return { intervals: rawActual, source: 'raw' }

  const plannedSteps = flattenPlannedSteps(
    getTimedPlanSteps(
      plannedWorkout?.structuredWorkout ? plannedWorkout : workout?.plannedWorkout,
      refs,
      workout?.type
    ),
    refs
  )

  const source = plannedSteps.length
    ? chooseActualIntervalsSource(rawActual, detectedActual, plannedSteps, refs)
    : 'raw'
  return { source, intervals: source === 'detected' ? detectedActual : rawActual }
}

/**
 * Render the detected/synced actual intervals as compact prompt rows.
 *
 * The workout-family context needed for cadence units and pace comes off the
 * `workout` row this function already receives, so the exported signature is
 * unchanged for `cli/debug/workout-facts.ts`, `scripts/dump-intervals.ts` and
 * `trigger/analyze-plan-adherence.ts` (CW-387).
 */
export function formatActualIntervalsForPrompt(
  workout: any,
  plannedWorkout?: any,
  refs?: AnalysisRefs
): string {
  const intervals = getActualIntervalsForAnalysis(workout, plannedWorkout, refs)
  if (intervals.length === 0) return 'N/A'

  const workoutType = workout?.type
  const family = getWorkoutFamily(workoutType)
  const cadenceScale = getIntervalCadenceScale(workout, intervals)
  // Pace is the leading metric for runs and useful for the other distance
  // sports; it is noise for indoor/strength work and for power-primary rides.
  const paceCapable = family !== 'ride' && family !== 'strength'
  const splitMeters = splitPaceMeters(workoutType)
  // The adherence facts next to these rows compare the same values with the plan
  const measure = measureIntervals(workout)

  return intervals
    .map((interval, idx) => {
      const minutes = Math.floor(interval.durationSeconds / 60)
      const seconds = interval.durationSeconds % 60
      const duration = `${minutes}m ${seconds}s`
      const [power, hr] = [measure(interval, 'avgPower'), measure(interval, 'avgHr')]
      const avgPower = power != null ? `${Math.round(power)}W` : 'N/A'
      const avgHr = hr != null ? `${Math.round(hr)}bpm` : 'N/A'
      const avgCadence = formatCadenceWithUnit(
        interval.avgCadence && interval.avgCadence * cadenceScale,
        workoutType,
        ''
      )
      const speed = measure(interval, 'avgSpeed')
      // `ActualInterval.avgSpeed` is m/s; 1000 / (m/s) is seconds per km.
      const avgPace = paceCapable
        ? ` | ${
            speed != null && Number.isFinite(speed) && speed > 0
              ? splitMeters
                ? splitPaceText(1000 / speed, splitMeters)
                : formatPromptPace(1000 / speed)
              : 'N/A'
          }`
        : ''
      const confidence =
        interval.confidence != null ? ` | conf ${(interval.confidence * 100).toFixed(0)}%` : ''
      const note = interval.ambiguityNote ? ` | note ${interval.ambiguityNote}` : ''
      return `Int ${idx + 1}: ${duration} | ${interval.type} | ${avgPower} | ${avgHr} | ${avgCadence}${avgPace}${confidence}${note}`
    })
    .join('\n      ')
}

/**
 * A duration-weighted aggregate over ONE group of resolved intervals.
 *
 * Every average is weighted by each segment's duration, not by segment count:
 * a mean-of-lap-means lets a 30-second stub count as much as a 4-minute rep,
 * which is the same class of error as quoting the session mean for an interval
 * metric. Cadence stays on whatever scale the caller's intervals carry (the
 * facts module never re-scales running cadence; `buildWorkoutAnalysisData` is
 * the single conversion point) — the weighting is linear, so normalising before
 * or after aggregation gives the same number.
 */
export type IntervalGroupSummary = {
  /** How many segments went into this aggregate. Never zero — the summary is `null` instead. */
  repCount: number
  totalDurationSeconds: number
  /** Mean segment length, i.e. `totalDurationSeconds / repCount`. */
  avgDurationSeconds: number
  avgPower: number | null
  avgHr: number | null
  avgCadence: number | null
  /** Duration-weighted mean speed in m/s, which is total distance over total time. */
  avgSpeed: number | null
  /** `1000 / avgSpeed`, i.e. seconds per kilometre; `null` when there is no usable speed. */
  avgPaceSecondsPerKm: number | null
}

export type IntervalGroupSummaries = {
  work: IntervalGroupSummary | null
  recovery: IntervalGroupSummary | null
}

/**
 * Warmup/cooldown markers, in the same languages `mapIntervalsToActual`
 * recognises when it splits `classification` into work/recovery.
 *
 * These segments are classified `recovery`, but they are not the *recoveries*
 * between reps: a warmup jog and a cooldown spin say nothing about how well the
 * athlete recovered mid-session, and folding them in is precisely what drags a
 * "recovery" figure toward the session mean. They are therefore excluded from
 * the recovery aggregate and, being non-work, never reach the work aggregate.
 */
const WARMUP_COOLDOWN_TOKENS = ['warm', 'cool', 'calentamiento', 'enfriamiento']

function isWarmupOrCooldownInterval(interval: ActualInterval): boolean {
  const lower = String(interval.type || '').toLowerCase()
  return WARMUP_COOLDOWN_TOKENS.some((token) => lower.includes(token))
}

/**
 * Duration-weighted mean of one metric over `intervals`.
 *
 * Segments whose metric is absent are skipped entirely rather than counted as
 * zero — a rep with no cadence sensor must not pull the cadence average down.
 * When every contributing segment has a non-positive duration (fixtures, or a
 * source that carries no timing at all) the weights are all zero, so the
 * function falls back to the unweighted mean rather than dividing by zero and
 * returning `NaN`.
 */
function durationWeightedMean(
  intervals: ActualInterval[],
  pick: (interval: ActualInterval) => number | null
): number | null {
  let weightedSum = 0
  let weight = 0
  let plainSum = 0
  let count = 0

  for (const interval of intervals) {
    const value = pick(interval)
    if (value === null || !Number.isFinite(value)) continue
    const duration = Number(interval.durationSeconds)
    plainSum += value
    count += 1
    if (Number.isFinite(duration) && duration > 0) {
      weightedSum += value * duration
      weight += duration
    }
  }

  if (count === 0) return null
  if (weight > 0) return weightedSum / weight
  return plainSum / count
}

/**
 * Aggregate one already-selected group of intervals.
 *
 * Returns `null` for an empty group rather than a zero-filled record: "there
 * were no work intervals" and "the work intervals averaged nothing" are
 * different statements, and only the first one is true of, say, a steady
 * endurance ride. Every metric is independently `null` when no segment in the
 * group carried it, so a run without a power meter reports no work power
 * instead of `0W`.
 */
export function summarizeIntervalGroup(intervals: ActualInterval[]): IntervalGroupSummary | null {
  if (!Array.isArray(intervals) || intervals.length === 0) return null

  const totalDurationSeconds = intervals.reduce((sum, interval) => {
    const duration = Number(interval.durationSeconds)
    return sum + (Number.isFinite(duration) && duration > 0 ? duration : 0)
  }, 0)

  const avgSpeed = durationWeightedMean(intervals, (interval) =>
    interval.avgSpeed !== null && Number(interval.avgSpeed) > 0 ? Number(interval.avgSpeed) : null
  )

  return {
    repCount: intervals.length,
    totalDurationSeconds,
    avgDurationSeconds: totalDurationSeconds / intervals.length,
    avgPower: positiveOrNull(durationWeightedMean(intervals, (interval) => interval.avgPower)),
    avgHr: durationWeightedMean(intervals, (interval) => positiveOrNull(interval.avgHr)),
    avgCadence: durationWeightedMean(intervals, (interval) => positiveOrNull(interval.avgCadence)),
    avgSpeed,
    avgPaceSecondsPerKm: avgSpeed !== null && avgSpeed > 0 ? 1000 / avgSpeed : null
  }
}

/**
 * Split the arbitrated interval set into work-only and recovery-only aggregates
 * (CW-381).
 *
 * The grouping reads the RESOLVED interval type — `classification`, which
 * `mapIntervalsToActual` derives from the label `resolveProviderIntervalTypes`
 * re-derived (CW-376) — and never `lap_splits`, which are the provider's
 * automatic per-distance splits and straddle warmup, reps, recoveries and
 * cooldown arbitrarily (CW-389).
 *
 * Why this exists: the payload gave the model per-lap rows plus session means
 * and nothing in between, so interval-level claims were made from the session
 * mean. A 4x4min threshold run was told its "average cadence of 162 spm is
 * somewhat low for threshold work" — 162 spm being the whole-session mean,
 * dragged down by warmup, recovery jogs and cooldown, while the four reps
 * themselves averaged 177 spm. The advice was inverted, not merely imprecise.
 */
export function buildIntervalGroupSummaries(
  intervals: ActualIntervalForAnalysis[]
): IntervalGroupSummaries {
  const all = Array.isArray(intervals) ? intervals : []
  const work = all.filter((interval) => interval.classification === 'work')
  const recovery = all.filter(
    (interval) => interval.classification === 'recovery' && !isWarmupOrCooldownInterval(interval)
  )

  return {
    work: summarizeIntervalGroup(work),
    recovery: summarizeIntervalGroup(recovery)
  }
}

function rateConfidence(score: number): FactConfidence {
  if (score >= 0.75) return 'high'
  if (score >= 0.4) return 'medium'
  return 'low'
}

/**
 * Median of the finite entries; `null` when there are none.
 *
 * `null` and `undefined` are dropped rather than coerced — `Number(null)` is a
 * perfectly finite `0`, which would drag a median of real intensity factors
 * toward zero every time a step carried no target.
 */
function medianOf(values: Array<number | null | undefined>): number | null {
  const finite = values
    .filter((value) => value !== null && value !== undefined)
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b)
  if (finite.length === 0) return null
  const middle = Math.floor(finite.length / 2)
  return finite.length % 2 === 1 ? finite[middle]! : (finite[middle - 1]! + finite[middle]!) / 2
}

/**
 * Whole-word race markers for the title/description.
 *
 * Substring matching used to be the rule here, which made `'event'` fire on
 * `prevention`, `eventually` and `events`, and `'race'` fire on `racecourse`
 * and `terrace` (CW-396). Word boundaries fix those, but they do not rescue a
 * bare `event`: `'Recovery spin after event'` is a whole-word match and still
 * is not a race. The bare token is therefore gone, and only phrasings that
 * actually frame the session as the event itself remain.
 */
const RACE_TITLE_PATTERN =
  /(?<![\p{L}\p{N}])(?:races?|racing|criteriums?|triathlons?|(?:half|semi)?marathons?|halbmarathon|event day|goal event|target event|a[- ]event|wettkampf|wedstrijd|compétition|competición|competizione|gara|(?:fél)?marat[oó]n|maratona|triatl[oó]n|verseny|гонка|соревнования|(?:полу)?марафон|триатлон)(?![\p{L}\p{N}])|レース|マラソン|比赛|比賽|马拉松/u

/** Words that make a session with a race word preparation for one, or its aftermath. */
const RACE_PREPARATION_PATTERN =
  /(?<![\p{L}\p{N}])(?:pre|post|prep|preparation|preparing|simulation|rehearsal|practice|training|recovery|openers|shakeout|race[- ](?:pace|specific|week|effort)|marathon[- ](?:pace|block|plan|effort)|(?:race|marathon|wettkampf|wedstrijd|verseny|maraton)[- ]temp[oó]|allure[- ](?:de )?(?:compétition|(?:semi[- ])?marathon)|ritmo[- ](?:(?:de|di) )?(?:competición|gara|(?:mezza |media )?marat[oó]na?)|темп (?:полу)?марафон\p{L}*|vorbereitung|simulación|préparation|récupération|preparación|recuperación|preparazione|recupero|allenamento|entrenamiento|entraînement|voorbereiding|herstel|felkészülés|előtti?|utáni?|подготовка|тренировка)(?![\p{L}\p{N}])|準備|練習|レース前|レース後|备战|赛前|赛后|训练|恢复|(?:レース|マラソン)ペース|(?:比赛|马拉松)配速/u

/** Words that put a session before or after a race when they come first: "easy run after the marathon". */
const RACE_PREPOSITION_PATTERN =
  /(?<![\p{L}\p{N}])(?:before|after|until|towards?|ahead of|avant|après|antes|después|prima d(?:i|ella|el)|dopo|vor|nach|voor|перед|после)(?![\p{L}\p{N}])/u

/** "Race warm-up" after the race word, "warm up for the race" before it; not "warm up + race". */
const WARMUP_AFTER_RACE_PATTERN =
  /^(?:[- ]day)?[\s:–-]*(?:(?:run|jog) )?(?:warm[- ]?up|cool[- ]?down)(?![\p{L}\p{N}])/u
const WARMUP_BEFORE_RACE_PATTERN =
  /(?<![\p{L}\p{N}])(?:warm[- ]?up|cool[- ]?down)(?![\p{L}\p{N}])(?:(?!\bthen\b|\band\b|\bwith\b|[+&,/]).)*$/u

const RACE_CATEGORIES = ['EVENT', 'RACE_A', 'RACE_B', 'RACE_C']
/** Strava's `workout_type` of a run and of a ride marked as a race. */
const STRAVA_RACE_TYPES = [1, 11]

function detectRaceContext(workout: any, plannedWorkout: any): boolean {
  // What the athlete or the provider marked as a race needs no wording.
  const raw = workout?.rawJson
  if (
    RACE_CATEGORIES.includes(plannedWorkout?.category) ||
    /\brace\b/i.test(`${plannedWorkout?.type || ''} ${workout?.type || ''}`) ||
    raw?.sub_type === 'RACE' ||
    raw?.race === true ||
    (workout?.source === 'strava' && STRAVA_RACE_TYPES.includes(raw?.workout_type))
  ) {
    return true
  }

  // Sentence by sentence, so that a remark elsewhere does not unmake a race.
  return [workout?.title, ...String(workout?.description || '').split(/[.!?\n。！？]+/)].some(
    (part) => {
      const text = String(part || '').toLowerCase()
      const race = RACE_TITLE_PATTERN.exec(text)
      return (
        race !== null &&
        !RACE_PREPARATION_PATTERN.test(text) &&
        !RACE_PREPOSITION_PATTERN.test(text.slice(0, race.index)) &&
        // With one on each side, the race itself is in between.
        WARMUP_BEFORE_RACE_PATTERN.test(text.slice(0, race.index)) ===
          WARMUP_AFTER_RACE_PATTERN.test(text.slice(race.index + race[0].length))
      )
    }
  )
}

function classifyArchetype(params: {
  actualIntervals: ActualInterval[]
  workout: any
  family: ReturnType<typeof getWorkoutFamily>
  analysisMode: AnalysisMode
  erg: ReturnType<typeof detectErg>
  plannedWorkout: any
  powerSourceType: PowerSourceType
  hrUsable: boolean
  motionPattern: MotionPattern
  refs: AnalysisRefs
}): WorkoutAnalysisFactsV2['guardrails']['archetype'] {
  const {
    workout,
    family,
    analysisMode,
    erg,
    plannedWorkout,
    powerSourceType,
    hrUsable,
    motionPattern,
    refs
  } = params
  const rationale: string[] = []
  const virtualContext =
    `${workout?.source || ''} ${workout?.type || ''} ${workout?.deviceName || ''} ${workout?.title || ''} ${workout?.description || ''}`.toLowerCase()
  const plannedSteps = flattenPlannedSteps(
    getTimedPlanSteps(plannedWorkout, refs, workout?.type),
    refs
  )
  const workSteps = plannedSteps.filter((step) => step.classification === 'work')
  const { actualIntervals } = params
  const actualWorkIntervals = actualIntervals.filter(
    (interval) => interval.classification === 'work'
  )
  const intervalCount = actualWorkIntervals.length
  const vi = Number(workout?.variabilityIndex || 0)
  // null means there was no power or threshold to calculate it from, not an easy session
  const intensity = positiveOrNull(workout?.intensity)
  const isRace = detectRaceContext(workout, plannedWorkout)

  // Evidence for the "repeated reps" vo2 arm (CW-396). The arm used to fire on
  // `intervalCount >= 6` alone, which is a count with no reference to how hard
  // the reps were: six 6-minute tempo blocks came back as `vo2` and the session
  // was then judged against VO2max expectations it was never meant to meet.
  //
  // Planned targets are the better evidence when a plan exists (they state the
  // athlete's intent); measured rep intensity is the fallback. Both are on the
  // same fraction-of-threshold scale. The median, not the max, so a single
  // sprint lap inside an otherwise steady set does not carry the whole session.
  const plannedWorkIntensityFactor = medianOf(workSteps.map((step) => step.intensityFactor))
  const repIntensityFactor =
    plannedWorkIntensityFactor ??
    medianOf(actualWorkIntervals.map((interval) => interval.intensity))
  // Duration is a shape proxy, only consulted when there is no intensity signal
  // at all (engine-detected intervals never carry one). Reps this short are not
  // sustainable at tempo, so repeating six of them is VO2-shaped by itself.
  const medianWorkRepSeconds = medianOf(
    actualWorkIntervals.map((interval) => interval.durationSeconds || null)
  )
  const hasRepeatedReps = intervalCount >= 6
  const plannedVo2Target = workSteps.some((step) => (step.intensityFactor || 0) >= 1.15)
  const repeatedHardReps =
    hasRepeatedReps && repIntensityFactor !== null && repIntensityFactor >= 1.1
  const repeatedShortReps =
    hasRepeatedReps &&
    repIntensityFactor === null &&
    medianWorkRepSeconds !== null &&
    medianWorkRepSeconds <= 300

  let primaryArchetype: PrimaryArchetype
  if (family === 'strength') primaryArchetype = 'strength'
  else if (isRace) {
    primaryArchetype = 'race'
    rationale.push('Workout details indicate an event/race context.')
  } else if (plannedVo2Target || repeatedHardReps || repeatedShortReps) {
    primaryArchetype = 'vo2'
    // Say which evidence actually fired; the old unconditional "Repeated hard
    // work intervals detected." asserted a hardness nothing in the arm checked.
    if (plannedVo2Target)
      rationale.push('Planned work steps target supra-threshold intensity (IF >= 1.15).')
    else if (repeatedHardReps)
      rationale.push(
        `${intervalCount} work reps at a median intensity factor of ${repIntensityFactor!.toFixed(2)} indicate repeated hard efforts.`
      )
    else {
      const repLength =
        medianWorkRepSeconds! >= 60
          ? `${(medianWorkRepSeconds! / 60).toFixed(1)}min`
          : `${Math.round(medianWorkRepSeconds!)}s`
      rationale.push(
        `${intervalCount} work reps with a median length of ${repLength} and no recorded intensity; short repeated reps are treated as VO2-shaped.`
      )
    }
  } else if (workSteps.some((step) => (step.intensityFactor || 0) >= 1.03)) {
    primaryArchetype = 'threshold'
    rationale.push('Planned work steps cluster around threshold intensity.')
  } else if (workSteps.some((step) => (step.intensityFactor || 0) >= 0.88)) {
    primaryArchetype = 'tempo'
    rationale.push('Planned work steps indicate sustained sub-threshold work.')
  } else if (intensity !== null && intensity <= 0.7 && (workout?.durationSec || 0) >= 1800) {
    primaryArchetype = 'recovery'
    rationale.push('Low intensity with meaningful duration suggests a recovery session.')
  } else if (
    (intensity !== null && intensity <= 0.85) ||
    analysisMode === 'pace' ||
    ((family === 'ride' || family === 'run') &&
      (workout?.durationSec || 0) >= 1800 &&
      vi > 0 &&
      vi <= 1.06)
  ) {
    primaryArchetype = 'endurance'
    rationale.push('Intensity and signal mode align with aerobic endurance work.')
  } else {
    primaryArchetype = 'mixed'
    rationale.push('Workout contains mixed signals without a single dominant intent.')
  }

  if (motionPattern.stopGoLikely && family !== 'ride' && family !== 'run') {
    primaryArchetype = 'mixed'
    rationale.push('Stop-and-go motion pattern overrides steady aerobic archetype assumptions.')
  }

  let executionEnvironment: ExecutionEnvironment = 'unknown'
  if (
    String(workout?.type || '')
      .toLowerCase()
      .includes('treadmill')
  )
    executionEnvironment = 'treadmill'
  else if (erg.detected) executionEnvironment = 'indoor_erg'
  else if (
    [
      'zwift',
      'virtualride',
      'virtual run',
      'virtualrun',
      'trainerroad',
      'rouvy',
      'bkool',
      'wahoo systm'
    ].some((token) => virtualContext.includes(token))
  ) {
    executionEnvironment = 'indoor_resistance'
    rationale.push('Virtual platform context indicates an indoor trainer or treadmill session.')
  } else if (workout?.trainer) executionEnvironment = 'indoor_resistance'
  else if (family === 'ride' || family === 'run') executionEnvironment = 'outdoor_free'

  let primaryMetric: PrimaryMetric = 'mixed'
  if (powerSourceType === 'measured') primaryMetric = hrUsable ? 'mixed' : 'power'
  else if (family === 'run') primaryMetric = 'pace'
  else if (hrUsable) primaryMetric = 'hr'
  else if (workout?.rpe || workout?.sessionRpe) primaryMetric = 'subjective'

  let sessionSteadiness: SessionSteadiness
  if (intervalCount >= 3 || workSteps.length >= 3) sessionSteadiness = 'intervalled'
  else if (motionPattern.stopGoLikely) sessionSteadiness = 'stochastic'
  else if (vi >= 1.12) sessionSteadiness = 'stochastic'
  else if (vi >= 1.06) sessionSteadiness = 'rolling'
  else if (workout?.durationSec >= 1800) sessionSteadiness = 'steady'
  else sessionSteadiness = 'rolling'

  if (sessionSteadiness === 'intervalled')
    rationale.push('Multiple work intervals indicate intervalled execution.')
  else if (sessionSteadiness === 'stochastic')
    rationale.push(
      motionPattern.stopGoLikely
        ? 'Stop-and-go motion pattern suggests stochastic pacing.'
        : 'High variability suggests stochastic pacing.'
    )
  else if (sessionSteadiness === 'steady')
    rationale.push('Low variability suggests steady-state execution.')

  return {
    primaryArchetype,
    executionEnvironment,
    primaryMetric,
    sessionSteadiness,
    confidence: rateConfidence(
      [
        (primaryArchetype as string) !== 'unknown',
        (executionEnvironment as string) !== 'unknown',
        primaryMetric !== 'mixed' || analysisMode !== 'mixed',
        (sessionSteadiness as string) !== 'unknown'
      ].filter(Boolean).length / 4
    ),
    rationale
  }
}

function deriveDecouplingV2(params: {
  workout: any
  family: ReturnType<typeof getWorkoutFamily>
  hrUsable: boolean
  warmupExcludedMinutes: number
  archetype: WorkoutAnalysisFactsV2['guardrails']['archetype']
  motionPattern: MotionPattern
}): WorkoutAnalysisFactsV2['performanceSignals']['decoupling'] {
  const { workout, family, hrUsable, warmupExcludedMinutes, archetype, motionPattern } = params
  const base = deriveDecoupling(workout, hrUsable, warmupExcludedMinutes, family, motionPattern)

  if (family !== 'ride' && family !== 'run') {
    return {
      interpretable: false,
      reason:
        'Classic decoupling is only interpreted for ride/run modalities with stable workload semantics.',
      effective: null,
      direction: 'unknown' as const,
      confidence: 'low' as FactConfidence
    }
  }

  if (!hrUsable) {
    return {
      interpretable: false,
      reason: 'Heart-rate telemetry is not reliable enough for decoupling.',
      effective: base.effective,
      direction: 'unknown' as const,
      confidence: 'low' as FactConfidence
    }
  }

  if (!base.valid) {
    return {
      interpretable: false,
      reason: 'Not enough reliable post-warmup workload data for decoupling.',
      effective: base.effective,
      direction: 'unknown' as const,
      confidence: 'low' as FactConfidence
    }
  }

  if (motionPattern.stopGoLikely) {
    return {
      interpretable: false,
      reason: 'Stop-and-go motion pattern makes classic decoupling misleading for this workout.',
      effective: base.effective,
      direction: base.direction as DecouplingDirection | 'unknown',
      confidence: base.confidence as FactConfidence
    }
  }

  if (['intervalled', 'stochastic'].includes(archetype.sessionSteadiness)) {
    return {
      interpretable: false,
      reason: `Session steadiness is ${archetype.sessionSteadiness}, so classic decoupling would be misleading.`,
      effective: base.effective,
      direction: base.direction as DecouplingDirection | 'unknown',
      confidence: base.confidence as FactConfidence
    }
  }

  if (archetype.primaryArchetype === 'race') {
    return {
      interpretable: false,
      reason: 'Race-like sessions are too stochastic for classic decoupling.',
      effective: base.effective,
      direction: base.direction as DecouplingDirection | 'unknown',
      confidence: base.confidence as FactConfidence
    }
  }

  return {
    interpretable: true,
    reason: null,
    effective: base.effective,
    direction: base.direction as DecouplingDirection | 'unknown',
    confidence: base.confidence as FactConfidence
  }
}

function getZoneDominance(zoneTimes: unknown, prefix: 'Z' | 'HRZ') {
  const values = asNumberArray(zoneTimes)
  if (values.length === 0) return null
  const total = values.reduce((sum, value) => sum + value, 0)
  if (total <= 0) return null
  let maxIndex = 0
  values.forEach((value, index) => {
    if (value > values[maxIndex]!) maxIndex = index
  })
  return `${prefix}${maxIndex + 1}`
}

/**
 * The time-weighted share of the readings above the athlete's threshold. Zone totals can't say it,
 * as a zone can hold both sides of the threshold.
 */
function getTimeAboveThresholdPct(
  time: unknown,
  readings: unknown,
  threshold: number,
  isReading?: (value: number) => boolean
): number | null {
  if (!(threshold > 0) || !hasZoneReadings(readings)) return null
  const [below, above] = calculateZoneSeconds(
    time,
    readings,
    [
      { name: 'below', min: 0, max: threshold },
      { name: 'above', min: threshold, max: Infinity }
    ],
    isReading
  )
  const total = below! + above!
  return total > 0 ? round((above! / total) * 100, 1) : null
}

function computeAverage(values: number[]): number | null {
  if (values.length === 0) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function deriveMotionPattern(workout: any): MotionPattern {
  const speed = asNumberArray(workout?.streams?.velocity).filter((value) => Number.isFinite(value))
  if (speed.length < 120) {
    return {
      stopGoLikely: false,
      zeroSpeedRatio: null,
      speedCoV: null,
      speedSurgeRatio: null,
      rationale: []
    }
  }

  const moving = speed.filter((value) => value > 0.3)
  const zeroSpeedRatio = round(speed.filter((value) => value <= 0.3).length / speed.length, 3)
  const movingMean = computeAverage(moving)
  const variance =
    moving.length > 0 && movingMean
      ? moving.reduce((sum, value) => sum + Math.pow(value - movingMean, 2), 0) / moving.length
      : null
  const speedCoV =
    variance !== null && movingMean && movingMean > 0
      ? round(Math.sqrt(variance) / movingMean, 3)
      : null

  const movingSorted = [...moving].sort((a, b) => a - b)
  const percentile = (ratio: number) => {
    if (movingSorted.length === 0) return null
    const index = Math.min(
      movingSorted.length - 1,
      Math.max(0, Math.floor((movingSorted.length - 1) * ratio))
    )
    return movingSorted[index] ?? null
  }
  const p25 = percentile(0.25)
  const p90 = percentile(0.9)
  const speedSurgeRatio = p25 !== null && p90 !== null && p25 > 0 ? round(p90 / p25, 2) : null

  const rationale: string[] = []
  if ((zeroSpeedRatio ?? 0) >= 0.08) {
    rationale.push('Frequent near-zero speed samples indicate stop-and-go execution.')
  }
  if ((speedCoV ?? 0) >= 0.35) {
    rationale.push('Speed variability is too high for steady-state pacing interpretation.')
  }
  if ((speedSurgeRatio ?? 0) >= 2.4) {
    rationale.push('Large speed surges indicate intermittent explosive efforts.')
  }

  return {
    stopGoLikely: rationale.length > 0,
    zeroSpeedRatio,
    speedCoV,
    speedSurgeRatio,
    rationale
  }
}

/* -------------------------------------------------------------------------- */
/* Rep-scoped signal scope (CW-393)                                            */
/* -------------------------------------------------------------------------- */

/**
 * Durability and stability signals answer "how consistent was the effort?".
 * For a steady ride the session IS the effort, so a session-wide statistic
 * answers the question. For an interval session it does not: a coefficient of
 * variation measured across warmup + reps + recovery jogs describes the SHAPE
 * of the session, not the athlete's execution, and a perfectly ridden 4x4min
 * therefore scored near zero on "execution stability" and ~20/100 on
 * "repeatability" once an endurance-buffer block was averaged in with the
 * threshold reps.
 *
 * `deriveDecouplingV2` and the `paceDriftApplicable` gate already refuse to
 * answer when the session shape makes the number meaningless. The helpers below
 * extend the same discipline to the remaining signals: for intervalled and
 * stochastic sessions they are measured over the comparable work reps, and when
 * no comparable rep set can be formed the signal is withheld WITH A REASON
 * rather than quietly falling back to the session-wide figure.
 */

/**
 * How similar two efforts' durations must be before they count as repetitions
 * of the same thing. 0.75 keeps a 4:00 rep together with a 3:05 one (cutting a
 * rep short is still doing that rep) while separating 4-minute threshold reps
 * from a long endurance-buffer block.
 */
const COMPARABLE_REP_DURATION_RATIO = 0.75

/**
 * How far two PLANNED targets may sit apart and still describe the same
 * prescription. Tight, because this compares what was ASKED for rather than
 * what was done: 0.95 IF and 1.05 IF are different steps.
 */
const COMPARABLE_PLANNED_TARGET_TOLERANCE = 0.1

/**
 * How far two EXECUTED efforts may sit apart and still be grouped as the same
 * rep type when there is no plan to group by.
 *
 * Deliberately loose. Grouping executed reps by how alike they are is circular,
 * and too tight a bar would split a genuine fade into two internally
 * "consistent" groups and then report the larger one — the mirror image of the
 * lie this ticket fixes. 0.25 is wide enough that any realistic fade stays
 * inside one group and is scored honestly, and narrow enough to separate a
 * Z2 buffer block from threshold reps.
 */
const COMPARABLE_ACTUAL_EFFORT_TOLERANCE = 0.25

/** Fewest comparable reps a rep-scoped repeatability number may be built from. */
const MIN_COMPARABLE_REPS = 3

function durationSimilarity(a: number, b: number): number {
  const longest = Math.max(a, b)
  return longest > 0 ? Math.min(a, b) / longest : 0
}

function relativeDelta(a: number, b: number): number {
  const largest = Math.max(Math.abs(a), Math.abs(b))
  return largest > 0 ? Math.abs(a - b) / largest : 0
}

function positiveOrNull(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) && value > 0 ? value : null
}

/** Coefficient of variation as a percentage; `null` when it is undefined. */
function coefficientOfVariationPct(values: number[]): number | null {
  if (values.length < 2) return null
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  if (!(mean > 0)) return null
  const variance = values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length
  return (Math.sqrt(variance) / mean) * 100
}

type RepEffortSource = 'speed' | 'power' | 'intensity'

/**
 * One effort number per rep, all drawn from the SAME channel.
 *
 * Mixing channels here would be a units bug rather than a rounding one — raw
 * watts sitting next to an intensity factor — so a channel is only used when
 * every rep in the set carries it.
 */
function resolveRepEfforts(
  reps: ActualInterval[],
  family: ReturnType<typeof getWorkoutFamily>
): { values: number[]; source: RepEffortSource } | null {
  if (reps.length === 0) return null
  const channels: Array<{ source: RepEffortSource; read: (rep: ActualInterval) => number | null }> =
    family === 'run'
      ? [
          { source: 'speed', read: (rep) => positiveOrNull(rep.avgSpeed) },
          { source: 'power', read: (rep) => positiveOrNull(rep.avgPower) },
          { source: 'intensity', read: (rep) => positiveOrNull(rep.intensity) }
        ]
      : [
          { source: 'power', read: (rep) => positiveOrNull(rep.avgPower) },
          { source: 'intensity', read: (rep) => positiveOrNull(rep.intensity) },
          { source: 'speed', read: (rep) => positiveOrNull(rep.avgSpeed) }
        ]

  for (const channel of channels) {
    const values = reps.map(channel.read)
    if (values.every((value): value is number => value !== null)) {
      return { values, source: channel.source }
    }
  }
  return null
}

/**
 * Greedy order-preserving clustering.
 *
 * A candidate joins a cluster only when it is comparable to EVERY member, not
 * merely to a representative: transitive drift is precisely how a 4-minute rep
 * ends up in the same group as a 20-minute block.
 */
function clusterComparable<T>(items: T[], comparable: (a: T, b: T) => boolean): T[][] {
  const clusters: T[][] = []
  for (const item of items) {
    const target = clusters.find((cluster) => cluster.every((member) => comparable(member, item)))
    if (target) target.push(item)
    else clusters.push([item])
  }
  return clusters
}

/** Do two planned work steps prescribe the same effort? */
function plannedPrescriptionMatches(
  a: FlattenedPlannedStep,
  b: FlattenedPlannedStep,
  refs: AnalysisRefs
): boolean {
  if (a.metric !== b.metric) return false
  if (durationSimilarity(a.durationSeconds, b.durationSeconds) < COMPARABLE_REP_DURATION_RATIO) {
    return false
  }
  const targetA = a.intensityFactor ?? resolveComparableTargetValue(a, refs)
  const targetB = b.intensityFactor ?? resolveComparableTargetValue(b, refs)
  // With no resolvable target on either side, duration is all the evidence
  // there is; with one resolvable and one not, they are not comparable.
  if (targetA === null || targetB === null) return targetA === targetB
  return relativeDelta(targetA, targetB) <= COMPARABLE_PLANNED_TARGET_TOLERANCE
}

/** Do two executed segments look like repetitions of the same effort? */
function executedRepsAreComparable(
  a: ActualInterval,
  b: ActualInterval,
  family: ReturnType<typeof getWorkoutFamily>
): boolean {
  if (durationSimilarity(a.durationSeconds, b.durationSeconds) < COMPARABLE_REP_DURATION_RATIO) {
    return false
  }
  const efforts = resolveRepEfforts([a, b], family)
  if (!efforts) return true
  return relativeDelta(efforts.values[0]!, efforts.values[1]!) <= COMPARABLE_ACTUAL_EFFORT_TOLERANCE
}

function meanRepEffort(
  reps: ActualInterval[],
  family: ReturnType<typeof getWorkoutFamily>
): number {
  const efforts = resolveRepEfforts(reps, family)
  return efforts ? (computeAverage(efforts.values) ?? 0) : 0
}

/**
 * The set of comparable work reps the rep-scoped signals are measured over.
 *
 * `active` is the session-shape gate; `reps` is empty with a `reason` whenever
 * the session is rep-scoped but no usable rep set exists. Callers must never
 * substitute a session-wide number when `active` is true and `reps` is empty —
 * presenting the session-wide figure as applicable is the bug being fixed.
 */
type RepScope = {
  active: boolean
  reps: ActualInterval[]
  basis: 'planned_step' | 'duration_intensity' | null
  reason: string | null
  /**
   * Planned work steps the alignment found no segment for at all. These are
   * genuine misses (execution evidence, CW-385/CW-386) rather than segments
   * that merely lack a measurement, so they are reported in the withholding
   * reason instead of being silently dropped. Whether a missed rep is a problem
   * is adherence's question (`workIntervalHitRate`), not repeatability's.
   */
  missedPlannedReps: number
  /** The unfiltered actual intervals, so callers need not extract them twice. */
  allActualIntervals: ActualInterval[]
}

function resolveRepScope(params: {
  actualIntervals: ActualInterval[]
  workout: any
  plannedWorkout?: any
  family: ReturnType<typeof getWorkoutFamily>
  refs: AnalysisRefs
  archetype: WorkoutAnalysisFactsV2['guardrails']['archetype']
}): RepScope {
  const { workout, plannedWorkout, family, refs, archetype } = params
  const allActualIntervals = params.actualIntervals
  // The same shapes `deriveDecouplingV2` refuses to interpret session-wide.
  const active = ['intervalled', 'stochastic'].includes(archetype.sessionSteadiness)

  if (!active) {
    return {
      active: false,
      reps: [],
      basis: null,
      reason: null,
      missedPlannedReps: 0,
      allActualIntervals
    }
  }

  const plannedSteps = flattenPlannedSteps(
    getTimedPlanSteps(
      plannedWorkout?.structuredWorkout ? plannedWorkout : workout?.plannedWorkout,
      refs,
      workout?.type
    ),
    refs
  )
  // CW-386's alignment, not a re-pairing by index: `pairs` already knows which
  // segment each planned step was executed as, and `actualSegments` is already
  // free of lap-button stubs.
  const alignment = alignPlannedToActualIntervals(plannedSteps, allActualIntervals)
  const workPairs = alignment.pairs.filter((pair) => pair.planned.classification === 'work')
  const missedPlannedReps = workPairs.filter((pair) => pair.actual === null).length

  // Preferred basis: reps that were prescribed as the same thing. This is what
  // keeps an endurance-buffer block out of a threshold rep's company, and it
  // groups on the PRESCRIPTION rather than on the execution, so the athlete's
  // actual variation stays fully visible inside the group.
  if (workPairs.length >= MIN_COMPARABLE_REPS) {
    const dominant = clusterComparable(workPairs, (a, b) =>
      plannedPrescriptionMatches(a.planned, b.planned, refs)
    )
      .map((cluster) => ({
        reps: cluster
          .map((pair) => pair.actual)
          .filter((actual): actual is ActualInterval => actual !== null),
        intensity: Math.max(...cluster.map((pair) => pair.planned.intensityFactor ?? 0))
      }))
      .sort((a, b) => b.reps.length - a.reps.length || b.intensity - a.intensity)[0]

    if (dominant && dominant.reps.length >= MIN_COMPARABLE_REPS) {
      return {
        active,
        reps: dominant.reps,
        basis: 'planned_step',
        reason: null,
        missedPlannedReps,
        allActualIntervals
      }
    }
  }

  // No plan (or a plan that yielded too few aligned reps): group the executed
  // work segments by duration and effort similarity instead.
  const workSegments = alignment.actualSegments.filter(
    (interval) => interval.classification === 'work'
  )
  if (workSegments.length >= MIN_COMPARABLE_REPS) {
    const dominant = clusterComparable(workSegments, (a, b) =>
      executedRepsAreComparable(a, b, family)
    ).sort((a, b) => b.length - a.length || meanRepEffort(b, family) - meanRepEffort(a, family))[0]

    if (dominant && dominant.length >= MIN_COMPARABLE_REPS) {
      return {
        active,
        reps: dominant,
        basis: 'duration_intensity',
        reason: null,
        missedPlannedReps,
        allActualIntervals
      }
    }
  }

  const missNote =
    missedPlannedReps > 0
      ? ` (${missedPlannedReps} planned work rep${missedPlannedReps === 1 ? ' was' : 's were'} not executed at all)`
      : ''
  const reason =
    workSegments.length < MIN_COMPARABLE_REPS
      ? `This session is ${archetype.sessionSteadiness}, so the signal is measured across its work reps, and only ${workSegments.length} executed work rep${workSegments.length === 1 ? '' : 's'} could be identified${missNote}.`
      : `This session is ${archetype.sessionSteadiness}, so the signal is measured across comparable work reps, and no group of at least ${MIN_COMPARABLE_REPS} comparable reps could be formed${missNote} — a session-wide figure here would compare unlike efforts.`

  return {
    active,
    reps: [],
    basis: null,
    reason,
    missedPlannedReps,
    allActualIntervals
  }
}

/**
 * Mean per-rep coefficient of variation, measured INSIDE each rep.
 *
 * Delegates to `calculateStabilityMetrics`, which already implements per-interval
 * CoV via its `intervals` argument — the whole-session call sites pass `[]` and
 * read `overallCoV`, which is what makes the session-wide number meaningless
 * for an interval session.
 */
function repScopedStabilityCoV(
  reps: ActualInterval[],
  stream: number[],
  options?: Parameters<typeof calculateStabilityMetrics>[2]
): number | null {
  if (stream.length === 0) return null
  const bounded = reps
    .filter(
      (rep) =>
        rep.startIndex !== null &&
        rep.endIndex !== null &&
        rep.startIndex < stream.length &&
        rep.endIndex > rep.startIndex
    )
    .map((rep) => ({
      type: 'WORK' as const,
      start_index: rep.startIndex!,
      end_index: Math.min(rep.endIndex!, stream.length - 1)
    }))
  if (bounded.length === 0) return null

  const stability = calculateStabilityMetrics(stream, bounded, options)
  if (!stability || stability.intervalStability.length === 0) return null
  return computeAverage(stability.intervalStability.map((entry) => entry.cov))
}

/**
 * First rep versus last rep, as a percentage of the first.
 *
 * Extracted verbatim from `deriveDurabilitySignals` so the rep-scoped and the
 * legacy call sites cannot drift apart. The delta is a ratio, so the units only
 * need to agree between the two ends: an intensity factor scaled to a
 * percent-of-threshold stands in when watts are missing.
 */
function firstVsLastRepDeltaPct(
  reps: ActualInterval[],
  family: ReturnType<typeof getWorkoutFamily>
): number | null {
  if (reps.length < 2) return null
  const first = reps[0]!
  const last = reps[reps.length - 1]!
  const metricOf = (interval: ActualInterval) =>
    family === 'run'
      ? (interval.avgSpeed ?? null)
      : (interval.avgPower ?? (interval.intensity !== null ? interval.intensity * 100 : null))
  const firstMetric = metricOf(first)
  const lastMetric = metricOf(last)
  if (firstMetric && lastMetric && firstMetric > 0) {
    return round(((firstMetric - lastMetric) / firstMetric) * 100, 1)
  }
  return null
}

/** Whether a signal answers the question this session poses, and why not. */
type SignalGate = { applicable: boolean; reason: string | null }

const OPEN_GATE: SignalGate = { applicable: true, reason: null }

/**
 * An evenly paced run varies by about 5% from GPS noise alone, and by more on hills, with
 * strides or with a tempo block. A score from that would call good runs unstable.
 */
const CONTINUOUS_RUN_STABILITY_GATE: SignalGate = {
  applicable: false,
  reason:
    'Execution stability is measured within work reps for runs, and this run has no set of repeated intervals. Pace changes over a whole run mostly come from GPS noise, hills and planned changes of pace, not from poor execution.'
}

type DurabilityGates = {
  lateSessionFade: SignalGate
  executionStability: SignalGate
  repeatability: SignalGate
}

type SportSpecificGates = {
  cadenceDrift: SignalGate
  cadenceStability: SignalGate
}

function deriveDurabilitySignals(params: {
  workout: any
  family: ReturnType<typeof getWorkoutFamily>
  suppressLateFade: boolean
  repScope: RepScope
}): {
  durability: WorkoutAnalysisFactsV2['performanceSignals']['durability']
  gates: DurabilityGates
} {
  const { workout, family, suppressLateFade, repScope } = params
  const time = asNumberArray(workout?.streams?.time)
  const power = asNumberArray(workout?.streams?.watts)
  const hr = asNumberArray(workout?.streams?.heartrate)
  const speed = asNumberArray(workout?.streams?.velocity)
  const cadence = asNumberArray(workout?.streams?.cadence)
  const actualIntervals = repScope.allActualIntervals.filter(
    (interval) => interval.classification === 'work'
  )
  const gates: DurabilityGates = {
    lateSessionFade: OPEN_GATE,
    executionStability: OPEN_GATE,
    repeatability: OPEN_GATE
  }

  let lateSessionFadePct: number | null = null
  if (repScope.active) {
    // A cooldown is not evidence of fatigue and the first 20% of an interval
    // session is warmup, so the only honest "did the athlete fade?" question is
    // first rep versus last rep. `hasTerminalRecoveryPhase` is deliberately not
    // consulted here: rep-scoped fade never reads the cooldown in the first
    // place, so there is nothing to suppress.
    lateSessionFadePct = firstVsLastRepDeltaPct(repScope.reps, family)
    if (lateSessionFadePct === null) {
      gates.lateSessionFade = {
        applicable: false,
        reason:
          repScope.reason ??
          'Late-session fade is measured first rep versus last rep for this session shape, and the reps carry no comparable measurement.'
      }
    }
  } else if (!suppressLateFade && family === 'ride' && power.length >= 120) {
    const chunk = Math.max(1, Math.floor(power.length * 0.2))
    const first = computeAverage(power.slice(0, chunk).filter((value) => value > 0))
    const last = computeAverage(power.slice(-chunk).filter((value) => value > 0))
    if (first && last && first > 0) lateSessionFadePct = round(((first - last) / first) * 100, 1)
  } else if (!suppressLateFade && family === 'run' && speed.length >= 120) {
    const chunk = Math.max(1, Math.floor(speed.length * 0.2))
    const first = computeAverage(
      speed.slice(0, chunk).filter((value) => value > WHOLE_NUMBER_OFFSET)
    )
    const last = computeAverage(speed.slice(-chunk).filter((value) => value > WHOLE_NUMBER_OFFSET))
    if (first && last && first > 0) lateSessionFadePct = round(((first - last) / first) * 100, 1)
  } else if (!suppressLateFade && power.length >= 120 && hr.length >= 120) {
    const fatigue = calculateFatigueSensitivity(
      power,
      hr,
      time.length ? time : power.map((_, index) => index)
    )
    lateSessionFadePct = round(fatigue?.decay, 1)
  }

  // Scoped to the comparable reps when there is a rep set, so first-vs-last is
  // a threshold rep against a threshold rep rather than against whatever block
  // happened to be classified as work last.
  const firstVsLastIntervalDeltaPct = repScope.active
    ? firstVsLastRepDeltaPct(repScope.reps, family)
    : firstVsLastRepDeltaPct(actualIntervals, family)

  const avgRecoveryDrop = Array.isArray(workout?.recoveryTrend)
    ? computeAverage(
        workout.recoveryTrend
          .map((entry: any) => Number(entry?.drop60s))
          .filter((value: number) => Number.isFinite(value) && value > 0)
      )
    : null
  const recoveryTrendScore =
    avgRecoveryDrop !== null ? round(clamp((avgRecoveryDrop / 35) * 100, 0, 100), 1) : null

  // The pacing signal execution stability is measured on: watts for a ride,
  // speed for a run. Anything else has no primary pacing stream here.
  const stabilityStream = family === 'ride' ? power : family === 'run' ? speed : []
  const stabilityWeight = family === 'run' ? 8 : 6
  const stabilityOptions = family === 'run' ? { activeAbove: MOVING_SPEED } : undefined
  const hasStabilitySignal =
    stabilityStream.length >= 120 &&
    calculateStabilityMetrics(stabilityStream, [], stabilityOptions) !== null

  let executionStabilityScore: number | null = null
  if (repScope.active) {
    // Mean CoV WITHIN each rep. The session-wide CoV below measures the
    // difference between warmup, reps and recovery jogs, which for an interval
    // session is the prescribed shape of the workout rather than a flaw in how
    // it was ridden.
    const repCoV = hasStabilitySignal
      ? repScopedStabilityCoV(repScope.reps, stabilityStream, stabilityOptions)
      : null
    if (repCoV !== null) {
      executionStabilityScore = round(clamp(100 - repCoV * stabilityWeight, 0, 100), 1)
    } else {
      gates.executionStability = {
        applicable: false,
        reason: !hasStabilitySignal
          ? 'Execution stability is unavailable because the primary pacing signal is missing or too sparse.'
          : (repScope.reason ??
            'Execution stability is measured within each work rep for this session shape, and the rep boundaries could not be located in the sample stream.')
      }
    }
  } else if (family === 'ride' && power.length >= 120) {
    const stability = calculateStabilityMetrics(power, [])
    executionStabilityScore =
      stability !== null ? round(clamp(100 - stability.overallCoV * 6, 0, 100), 1) : null
  } else if (family === 'run' && hasStabilitySignal) {
    gates.executionStability = CONTINUOUS_RUN_STABILITY_GATE
  }

  let repeatabilityScore: number | null = null
  if (repScope.active) {
    // Comparable reps only. Lumping an endurance-buffer block in with threshold
    // reps is what turned three reps at 271/274/276 W - a CoV of 0.75%, which is
    // excellent - into a ~20/100 "inconsistent" verdict.
    const efforts =
      repScope.reps.length >= MIN_COMPARABLE_REPS ? resolveRepEfforts(repScope.reps, family) : null
    const cov = efforts ? coefficientOfVariationPct(efforts.values) : null
    if (cov !== null) {
      repeatabilityScore = round(clamp(100 - cov * 8, 0, 100), 1)
    } else {
      gates.repeatability = {
        applicable: false,
        reason:
          repScope.reason ??
          `Repeatability needs at least ${MIN_COMPARABLE_REPS} comparable work reps carrying the same measurement, and this session does not provide them.`
      }
    }
  } else if (actualIntervals.length >= 3) {
    const intervalMetrics = actualIntervals
      .map((interval) => (family === 'run' ? interval.avgSpeed : interval.avgPower))
      .filter((value): value is number => value !== null && Number.isFinite(value) && value > 0)
    if (intervalMetrics.length >= 3) {
      const cov = coefficientOfVariationPct(intervalMetrics)
      if (cov !== null) repeatabilityScore = round(clamp(100 - cov * 8, 0, 100), 1)
    }
  }

  return {
    durability: {
      lateSessionFadePct,
      firstVsLastIntervalDeltaPct,
      recoveryTrendScore,
      executionStabilityScore,
      repeatabilityScore
    },
    gates
  }
}

function deriveSportSpecificSignals(params: {
  workout: any
  family: ReturnType<typeof getWorkoutFamily>
  archetype: WorkoutAnalysisFactsV2['guardrails']['archetype']
  motionPattern: MotionPattern
  repScope: RepScope
}): {
  sportSpecific: WorkoutAnalysisFactsV2['performanceSignals']['sportSpecific']
  gates: SportSpecificGates
} {
  const { workout, family, archetype, motionPattern, repScope } = params
  const cadence = asNumberArray(workout?.streams?.cadence)
  const speed = asNumberArray(workout?.streams?.velocity)
  let cadenceDriftPct: number | null = null
  let cadenceStabilityScore: number | null = null
  let pacingDriftPct: number | null = null
  let cadenceDriftGate: SignalGate = OPEN_GATE
  let cadenceStabilityGate: SignalGate = OPEN_GATE
  let torqueProfile: WorkoutAnalysisFactsV2['performanceSignals']['sportSpecific']['torqueProfile'] =
    'unknown'

  if (repScope.active) {
    // First rep versus last rep. The 20%-window form reads the warmup spin-up
    // against the cooldown and reports the difference as fatigue-driven decay.
    const repCadences = repScope.reps.map((rep) => positiveOrNull(rep.avgCadence))
    const first = repCadences[0] ?? null
    const last = repCadences[repCadences.length - 1] ?? null
    if (repCadences.length >= 2 && first !== null && last !== null) {
      cadenceDriftPct = round(((first - last) / first) * 100, 1)
    } else {
      cadenceDriftGate = {
        applicable: false,
        reason:
          repScope.reason ??
          'Cadence drift is measured first rep versus last rep for this session shape, and the reps carry no cadence.'
      }
    }
  } else if (cadence.length >= 120) {
    const chunk = Math.max(1, Math.floor(cadence.length * 0.2))
    const first = computeAverage(cadence.slice(0, chunk).filter((value) => value > 0))
    const last = computeAverage(cadence.slice(-chunk).filter((value) => value > 0))
    if (first && last && first > 0) cadenceDriftPct = round(((first - last) / first) * 100, 1)
  }

  // Cadence stability follows the same rule as every other structure-scoped
  // signal (CW-427): when the session has a comparable rep set, the CoV is
  // measured WITHIN each work rep. Session-wide, the number is dominated by the
  // gap between rep cadence and recovery-jog cadence — which is the prescribed
  // shape of the session, not a flaw in how it was ridden. A steady session has
  // no rep structure to scope to, so it keeps the session-wide CoV.
  //
  // Both leave out coasting (0 rpm). The score is about how evenly the athlete pedals;
  // five seconds of coasting in a 4-minute rep used to cost more than 60 points.
  const sessionCadence = cadence.length >= 120 ? calculateStabilityMetrics(cadence, []) : null
  if (repScope.active) {
    const repCoV = sessionCadence
      ? repScopedStabilityCoV(repScope.reps, cadence, { skipInactiveInIntervals: true })
      : null
    if (repCoV !== null) {
      cadenceStabilityScore = round(clamp(100 - repCoV * 5, 0, 100), 1)
    } else {
      cadenceStabilityGate = {
        applicable: false,
        reason: !sessionCadence
          ? 'Cadence stability is unavailable because cadence telemetry is missing or too sparse.'
          : (repScope.reason ??
            'Cadence stability is measured within each work rep for this session shape, and the rep boundaries could not be located in the cadence stream.')
      }
    }
  } else if (sessionCadence) {
    cadenceStabilityScore = round(clamp(100 - sessionCadence.overallCoV * 5, 0, 100), 1)
  }

  const paceDriftApplicable =
    family === 'run' &&
    !motionPattern.stopGoLikely &&
    !['intervalled', 'stochastic'].includes(archetype.sessionSteadiness)

  if (speed.length >= 120 && paceDriftApplicable) {
    const chunk = Math.max(1, Math.floor(speed.length * 0.2))
    const first = computeAverage(
      speed.slice(0, chunk).filter((value) => value > WHOLE_NUMBER_OFFSET)
    )
    const last = computeAverage(speed.slice(-chunk).filter((value) => value > WHOLE_NUMBER_OFFSET))
    if (first && last && first > 0) pacingDriftPct = round(((first - last) / first) * 100, 1)
  }

  if (family === 'ride') {
    const avgCadence = Number(
      workout?.averageCadence || computeAverage(cadence.filter((value) => value > 0)) || 0
    )
    if (avgCadence > 0) {
      if (avgCadence < 80) torqueProfile = 'low_cadence_force'
      else if (avgCadence > 95) torqueProfile = 'high_cadence_spin'
      else torqueProfile = 'neutral'
    }
  } else {
    torqueProfile = 'unknown'
  }

  return {
    sportSpecific: {
      cadenceDriftPct,
      cadenceStabilityScore,
      torqueProfile,
      pacingDriftPct
    },
    gates: { cadenceDrift: cadenceDriftGate, cadenceStability: cadenceStabilityGate }
  }
}

function deriveSignalApplicability(params: {
  workout: any
  family: ReturnType<typeof getWorkoutFamily>
  archetype: WorkoutAnalysisFactsV2['guardrails']['archetype']
  motionPattern: MotionPattern
  durability: WorkoutAnalysisFactsV2['performanceSignals']['durability']
  sportSpecific: WorkoutAnalysisFactsV2['performanceSignals']['sportSpecific']
  gates: DurabilityGates & SportSpecificGates
}): WorkoutAnalysisFactsV2['performanceSignals']['applicability'] {
  const { workout, family, archetype, motionPattern, durability, sportSpecific, gates } = params
  const durationSec = Number(workout?.durationSec || 0)
  const hasReliableSteadyState =
    durationSec >= 1800 &&
    !motionPattern.stopGoLikely &&
    !['intervalled', 'stochastic'].includes(archetype.sessionSteadiness)

  /**
   * Applicability is `gate && value`, never `value` alone (CW-393).
   *
   * A number existing says nothing about whether it answers the question this
   * session poses. The gate carries that judgement, and its reason - the one
   * that names the actual session shape - wins over the generic fallback.
   */
  const resolve = (
    gate: SignalGate,
    value: number | null,
    fallbackReason: string
  ): SignalApplicability =>
    gate.applicable && value !== null
      ? { applicable: true, reason: null }
      : { applicable: false, reason: gate.reason ?? fallbackReason }

  return {
    lateSessionFade: resolve(
      gates.lateSessionFade,
      durability.lateSessionFadePct,
      hasReliableSteadyState
        ? 'Late-session fade could not be estimated from the available signals.'
        : 'Late-session fade is not meaningful for stochastic, intervalled, or cooldown-biased sessions.'
    ),
    executionStability: resolve(
      gates.executionStability,
      durability.executionStabilityScore,
      family === 'ride' || family === 'run'
        ? 'Execution stability is unavailable because the primary pacing signal is missing or too sparse.'
        : 'Execution stability is not a primary signal for this modality.'
    ),
    repeatability: resolve(
      gates.repeatability,
      durability.repeatabilityScore,
      archetype.sessionSteadiness === 'intervalled'
        ? 'Repeatability needs enough comparable work intervals and those were not available.'
        : 'Repeatability is only meaningful when the session contains comparable repeated efforts.'
    ),
    cadenceDrift: resolve(
      gates.cadenceDrift,
      sportSpecific.cadenceDriftPct,
      'Cadence drift is unavailable because cadence telemetry is missing or too sparse.'
    ),
    cadenceStability: resolve(
      gates.cadenceStability,
      sportSpecific.cadenceStabilityScore,
      'Cadence stability is unavailable because cadence telemetry is missing or too sparse.'
    ),
    pacingDrift:
      sportSpecific.pacingDriftPct !== null
        ? { applicable: true, reason: null }
        : {
            applicable: false,
            reason:
              family === 'run' &&
              !motionPattern.stopGoLikely &&
              !['intervalled', 'stochastic'].includes(archetype.sessionSteadiness)
                ? 'Pacing drift could not be estimated from the available pace signal.'
                : 'Pacing drift is only interpreted for steady run-like sessions with stable pace semantics.'
          }
  }
}

/** With fewer planned intervals than this one of them decides the whole hit rate. */
const MIN_RELIABLE_WORK_STEPS = 3

function isPlannedRecovery(step: FlattenedPlannedStep): boolean {
  return step.classification === 'recovery' && !step.isPriming
}

/** Longest stretch, in seconds, that is averaged to find an effort outside the intervals. */
const UNCLAIMED_EFFORT_WINDOW_SEC = 30

/**
 * Whether the recording shows efforts at the level of the missed intervals at other times, for
 * at least half as long as those were planned. Then the athlete may have done them, and the
 * steps may be placed wrongly (CW-1298).
 */
function hasUnclaimedEffort(
  workout: any,
  alignment: PlannedActualAlignment,
  missed: Array<{ planned: FlattenedPlannedStep; minimum: number }>
): boolean {
  const metric = missed[0]?.planned.metric
  if (metric !== 'power' && metric !== 'pace') return false
  const steps = missed.filter(({ planned, minimum }) => planned.metric === metric && minimum > 0)
  const values = asNumberArray(
    metric === 'power' ? workout?.streams?.watts : workout?.streams?.velocity
  )
  const time = asNumberArray(workout?.streams?.time)
  if (steps.length === 0 || time.length < 2 || values.length !== time.length) return false

  const claimed = new Array<boolean>(values.length).fill(false)
  for (const { planned, actual } of alignment.pairs) {
    if (!actual || isPlannedRecovery(planned)) continue
    if (actual.startIndex === null || actual.endIndex === null) return false
    claimed.fill(true, actual.startIndex, actual.endIndex + 1)
  }

  const secondsPerSample = (time[time.length - 1]! - time[0]!) / (time.length - 1)
  if (!(secondsPerSample > 0)) return false
  const durations = steps.map(({ planned }) => planned.durationSeconds)
  const windowSeconds = Math.min(UNCLAIMED_EFFORT_WINDOW_SEC, Math.min(...durations) / 2)
  const size = Math.max(1, Math.round(windowSeconds / secondsPerSample))
  const minimum = Math.min(...steps.map((step) => step.minimum))

  let effortSamples = 0
  for (let start = 0; start + size <= values.length;) {
    let sum = 0
    let end = start
    while (end < start + size && !claimed[end]) sum += values[end++] || 0
    if (end < start + size) {
      start = end + 1
    } else if (sum / size >= minimum) {
      effortSamples += size
      start = end
    } else {
      start++
    }
  }
  const missedSeconds = durations.reduce((total, seconds) => total + seconds, 0)
  return effortSamples * secondsPerSample >= missedSeconds / 2
}

/** How much longer or shorter than its step an effort can be and still be that interval. */
const INTERVAL_MAX_DURATION_RATIO = 1.5
const INTERVAL_MIN_DURATION_RATIO = 0.5
/** A break between two efforts is at most this share of their power, speed or heart rate. */
const BREAK_MAX_EFFORT_SHARE = 0.9
/** What an interval has measured for the metric of a target. */
const MEASURED_BY = {
  power: 'avgPower',
  pace: 'avgSpeed',
  heartRate: 'avgHr',
  rpe: 'avgPower'
} as const

/** A stretch needs readings for this share of its time to have an average. */
const MEASURED_MIN_SHARE = 0.5

/**
 * What an interval has for the metric of a target. A detected interval only has the average of the
 * metric it was found by, and a target can be in another one, such as heart rate on a ride with
 * power (CW-1592). Then the recording says it. Null when it was not measured, 0 when it was 0.
 *
 * Only for comparing with a target. The intervals themselves stay as they are, because other
 * measures, such as repeatability, take the metric that is there.
 */
function measureIntervals(
  workout: any
): (actual: ActualInterval, key: 'avgPower' | 'avgSpeed' | 'avgHr') => number | null {
  const { streams } = workout ?? {}
  const time = asNumberArray(streams?.time)
  const seconds = sampleCoverageSeconds(time)
  const readingsOf = (stream: unknown, isReading: (value: unknown) => boolean) => {
    if (!Array.isArray(stream) || stream.length !== time.length) return null
    if (!stream.some((value) => Number(value) > 0)) return null
    return stream.map((value) => (isReading(value) ? Number(value) : NaN))
  }
  const isNumber = (value: unknown) => value != null && Number.isFinite(Number(value))
  const readings = {
    avgPower: readingsOf(streams ? measuredPower(streams) : null, isNumber),
    avgSpeed: readingsOf(streams?.velocity, isNumber),
    // 0 means the sensor sent no reading
    avgHr: readingsOf(streams?.heartrate, (value) => Number(value) > 0)
  }
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

  return (actual, key) => {
    const values = readings[key]
    if (actual[key] !== null || !values) return actual[key]
    if (actual.startIndex === null || actual.endIndex === null) return null
    const stretch = values.slice(actual.startIndex, actual.endIndex + 1)
    const weights = seconds.slice(actual.startIndex, actual.endIndex + 1)
    const measured = sum(weights.filter((_, index) => Number.isFinite(stretch[index])))
    return measured >= sum(weights) * MEASURED_MIN_SHARE ? averageByTime(stretch, weights) : null
  }
}

/**
 * Whether the efforts matched to the plan are its intervals and not parts of another session,
 * such as a steady ride cut along the plan: about as long as planned (the last one may have been
 * cut short), with an easier stretch wherever the plan has a recovery between them (CW-1364).
 */
function hasPlannedShape(
  { pairs, actualSegments }: PlannedActualAlignment,
  measure: ReturnType<typeof measureIntervals>
): boolean {
  const done = pairs.flatMap(({ planned, actual }, index) =>
    planned.classification === 'work' && actual ? [{ planned, actual, index }] : []
  )
  // Speed says little on hills, so it counts only when the plan is by pace
  const isEasier = (
    rest: ActualInterval,
    effort: ActualInterval,
    metric: FlattenedPlannedStep['metric']
  ) =>
    ([MEASURED_BY[metric ?? 'power'], 'avgPower'] as const).some((key) => {
      const [easy, hard] = [measure(rest, key), measure(effort, key)]
      return easy !== null && hard !== null && hard > 0 && easy <= hard * BREAK_MAX_EFFORT_SHARE
    })
  return done.every(({ planned, actual, index }, position) => {
    const next = done[position + 1]
    const [plannedLength, actualLength] = comparableLengths(planned, actual)
    const ratio = plannedLength > 0 ? actualLength / plannedLength : 1
    if (ratio >= INTERVAL_MAX_DURATION_RATIO) return false
    if (!next) return true
    if (ratio < INTERVAL_MIN_DURATION_RATIO) return false
    if (!pairs.slice(index, next.index).some((pair) => isPlannedRecovery(pair.planned))) return true
    return actualSegments
      .slice(actualSegments.indexOf(actual) + 1, actualSegments.indexOf(next.actual))
      .some((segment) => isEasier(segment, actual, planned.metric))
  })
}

function deriveAdherence(params: {
  actualIntervals: ActualInterval[]
  workout: any
  plannedWorkout: any
  family: ReturnType<typeof getWorkoutFamily>
  refs: AnalysisRefs
  metricOrder?: PlannedStepMetric[] | null
  demotedMetrics?: PlannedStepMetric[] | null
  /** False when the power is estimated or of unknown origin. */
  powerIsMeasured?: boolean
}): WorkoutAnalysisFactsV2['adherence'] {
  const { workout, plannedWorkout, family, refs, metricOrder, demotedMetrics, powerIsMeasured } =
    params
  if (!plannedWorkout) {
    return {
      planLinked: false,
      adherenceAssessable: false,
      adherenceReason: 'No linked planned workout is available.',
      completionPct: null,
      durationVsPlanPct: null,
      workIntervalHitRate: null,
      recoveryHitRate: null,
      cadenceHitRate: null,
      cadencePrescribed: false,
      cadenceAssessable: false,
      targetOvershootPct: null,
      targetUndershootPct: null,
      structureMatched: false,
      executionClassification: 'not_assessable'
    }
  }

  const plannedDuration = Number(plannedWorkout?.durationSec || 0)
  const actualDuration = Number(workout?.durationSec || 0)
  const durationVsPlanPct =
    plannedDuration > 0 ? round((actualDuration / plannedDuration) * 100, 1) : null
  const completionPct =
    durationVsPlanPct !== null ? round(clamp(durationVsPlanPct, 0, 140), 1) : null

  const plannedSteps = flattenPlannedSteps(
    getTimedPlanSteps(plannedWorkout, refs, workout?.type),
    refs,
    metricOrder,
    demotedMetrics
  )
  const { actualIntervals } = params
  // One alignment for every comparison below: work steps, recovery steps and
  // cadence targets all read the same pairs, so they cannot disagree about
  // which executed segment a given planned step belongs to (CW-386).
  const alignment = alignPlannedToActualIntervals(plannedSteps, actualIntervals)
  const comparableActual = alignment.actualSegments
  const plannedWork = plannedSteps.filter((step) => step.classification === 'work')
  const plannedRecovery = plannedSteps.filter(isPlannedRecovery)
  const primingSegments = new Set(
    alignment.pairs.flatMap(({ planned, actual }) => (planned.isPriming && actual ? [actual] : []))
  )
  const comparedActual = comparableActual.filter((segment) => !primingSegments.has(segment))
  const actualWork = comparedActual.filter((step) => step.classification === 'work')
  const actualRecovery = comparedActual.filter((step) => step.classification === 'recovery')

  if (plannedSteps.length === 0) {
    return {
      planLinked: true,
      adherenceAssessable: false,
      adherenceReason: 'Linked plan has no structured steps to compare.',
      completionPct,
      durationVsPlanPct,
      workIntervalHitRate: null,
      recoveryHitRate: null,
      cadenceHitRate: null,
      cadencePrescribed: false,
      cadenceAssessable: false,
      targetOvershootPct: null,
      targetUndershootPct: null,
      structureMatched: false,
      executionClassification:
        durationVsPlanPct !== null && durationVsPlanPct >= 60
          ? 'unstructured_substitution'
          : 'not_assessable'
    }
  }

  if (actualIntervals.length === 0) {
    return {
      planLinked: true,
      adherenceAssessable: false,
      adherenceReason: 'Actual interval segmentation is unavailable for precise adherence scoring.',
      completionPct,
      durationVsPlanPct,
      workIntervalHitRate: null,
      recoveryHitRate: null,
      cadenceHitRate: null,
      cadencePrescribed: plannedSteps.some((step) => step.cadence !== null),
      cadenceAssessable: false,
      targetOvershootPct: null,
      targetUndershootPct: null,
      structureMatched: false,
      executionClassification:
        durationVsPlanPct !== null &&
        durationVsPlanPct >= 60 &&
        (family === 'ride' || family === 'run')
          ? 'unstructured_substitution'
          : 'not_assessable'
    }
  }

  const cadencePlanned = plannedSteps.filter((step) => step.cadence !== null)
  const measure = measureIntervals(workout)
  const pairMetric = (
    planned: FlattenedPlannedStep,
    actual: ActualInterval | null
  ): { deltaPct: number | null; hit: boolean; comparable: boolean; isUnknown?: boolean } => {
    const target = resolveComparableTargetValue(planned, refs)
    const bounds = resolveComparableTargetBounds(planned, refs)
    let actualValue: number | null = null
    let threshold = 10

    if (planned.metric === 'power') {
      actualValue = actual && measure(actual, 'avgPower')
    } else if (planned.metric === 'pace') {
      actualValue = actual && measure(actual, 'avgSpeed')
      threshold = 8
    } else if (planned.metric === 'heartRate') {
      actualValue = actual && measure(actual, 'avgHr')
      threshold = 6
    } else if (planned.metric === 'rpe') {
      // Both sides are intensity factors: `resolveComparableTargetValue`
      // returns `planned.intensityFactor` (rpe / 10, clamped) and
      // `ActualInterval.intensity` is normalised to the same fraction-of-
      // threshold scale in `mapIntervalsToActual`. Comparing the raw provider
      // percentage here produced deltas in the thousands of percent.
      actualValue = actual?.intensity ?? null
      threshold = 10
    }

    if (
      bounds &&
      actualValue !== null &&
      Number.isFinite(actualValue) &&
      actualValue > 0 &&
      bounds.end > 0
    ) {
      // Default formatting wraps single targets in a narrow range. Preserve their tolerance.
      const midpoint = (bounds.start + bounds.end) / 2
      if (
        (actualValue >= bounds.start && actualValue <= bounds.end) ||
        (!planned.targetUnits?.includes('zone') &&
          Math.abs(actualValue - midpoint) <= (midpoint * threshold) / 100)
      ) {
        return { deltaPct: 0, hit: true, comparable: true }
      }

      const reference = actualValue < bounds.start ? bounds.start : bounds.end
      const deltaPct = ((actualValue - reference) / reference) * 100
      return { deltaPct, hit: false, comparable: true }
    }

    if (
      target === null ||
      !Number.isFinite(target) ||
      target <= 0 ||
      actualValue === null ||
      !Number.isFinite(actualValue) ||
      actualValue <= 0
    ) {
      // Done, but nothing was measured to compare with the target
      const isUnknown = actual !== null && planned.metric !== null && actualValue === null
      return { deltaPct: null, hit: false, comparable: false, isUnknown }
    }

    const deltaPct = ((actualValue - target) / target) * 100
    return { deltaPct, hit: Math.abs(deltaPct) <= threshold, comparable: true }
  }

  // Unresolved references and absent RPE evidence cannot establish a miss.
  const isUnmeasurableStep = (
    planned: FlattenedPlannedStep,
    actual: ActualInterval | null,
    result: { comparable: boolean; isUnknown?: boolean }
  ) =>
    actual !== null &&
    !result.comparable &&
    (result.isUnknown ||
      planned.metric === 'rpe' ||
      planned.metric === null ||
      (resolveComparableTargetValue(planned, refs) === null &&
        !resolveComparableTargetBounds(planned, refs)))

  /**
   * The same rule for cadence targets (CW-419). A cadence-prescribed step can
   * only be scored when its aligned segment actually carries a cadence
   * measurement: riding a cadence-targeted plan on a bike with no cadence
   * sensor says nothing about whether the athlete respected the prescription.
   * Those steps leave the denominator instead of scoring as misses, so a
   * session with no cadence stream reports `cadenceHitRate: null` /
   * `cadenceAssessable: false` rather than a hard zero the AI would read as
   * total non-compliance.
   *
   * `actual !== null` is load-bearing: a planned step the alignment could not
   * pair at all is execution evidence (see the note below) and keeps counting
   * as a miss, exactly as CW-386 established.
   */
  const isUnmeasurableCadenceStep = (actual: ActualInterval | null) =>
    actual !== null &&
    (actual.avgCadence === null || !Number.isFinite(actual.avgCadence) || actual.avgCadence <= 0)

  /**
   * A planned step the alignment could not pair at all is a different case from
   * CW-385's unmeasurable RPE step, and is treated differently on purpose.
   *
   * CW-385 excludes a step when the segment exists but carries no comparable
   * measurement - the athlete may well have executed it perfectly and the file
   * simply cannot say. Here there is no segment at all: the alignment already
   * tolerates extra laps, split laps and stub fragments, so a planned step with
   * no counterpart left is evidence the work was not executed, not evidence
   * that the measurement is missing. Those steps therefore stay in the
   * denominator and count as misses - which is also what index pairing did for
   * planned steps past the end of the actual list, so no session gets a better
   * hit rate merely because alignment replaced indexing.
   */

  let workHits = 0
  let recoveryHits = 0
  let cadenceHits = 0
  // Denominators start at every planned step and shrink only when the step
  // turns out to be unmeasurable (see `isUnmeasurableStep` /
  // `isUnmeasurableCadenceStep`).
  let scorableWorkSteps = plannedWork.length
  // Counted as misses above, although they show missing or doubtful data, not a missed interval
  let doubtfulWorkSteps = 0
  const isTrustedMetric = (metric: FlattenedPlannedStep['metric']) => {
    if (metric === null || demotedMetrics?.includes(metric)) return false
    // Without the athlete's own threshold a relative target has nothing to be compared with
    if (metric === 'power') return Boolean(powerIsMeasured) && refs.ftp > 0
    if (metric === 'heartRate') return refs.lthr > 0 || refs.maxHr > 0
    if (metric === 'pace') return refs.thresholdPace > 0
    return true
  }
  let scorableRecoverySteps = plannedRecovery.length
  let scorableCadenceSteps = cadencePlanned.length
  const overshoots: number[] = []
  const undershoots: number[] = []
  const missedWork: Array<{ planned: FlattenedPlannedStep; result: { deltaPct: number | null } }> =
    []

  for (const { planned, actual } of alignment.pairs) {
    if (planned.classification !== 'work') continue
    const result = pairMetric(planned, actual)
    if (isUnmeasurableStep(planned, actual, result)) {
      scorableWorkSteps--
      continue
    }
    if ((actual !== null && !result.comparable) || !isTrustedMetric(planned.metric)) {
      doubtfulWorkSteps++
    }
    if (result.hit) workHits++
    else missedWork.push({ planned, result })
    if (result.deltaPct !== null && result.deltaPct > 0) overshoots.push(result.deltaPct)
    if (result.deltaPct !== null && result.deltaPct < 0) undershoots.push(Math.abs(result.deltaPct))
  }

  for (const { planned, actual } of alignment.pairs) {
    if (!isPlannedRecovery(planned)) continue
    const result = pairMetric(planned, actual)
    if (isUnmeasurableStep(planned, actual, result)) {
      scorableRecoverySteps--
      continue
    }
    if (result.hit) recoveryHits++
  }

  const cadenceScale = getIntervalCadenceScale(workout, actualIntervals)
  // Cadence reads the same aligned pairs as the loops above. It used to walk
  // `plannedSteps[i]` against `actualIntervals[i]` with no classification
  // filter at all, so rep 1 of the plan was routinely scored against the
  // athlete's warmup lap (CW-386).
  for (const { planned, actual } of alignment.pairs) {
    if (planned.cadence === null) continue
    if (isUnmeasurableCadenceStep(actual)) {
      scorableCadenceSteps--
      continue
    }
    const measuredCadence = actual?.avgCadence ?? null
    // No aligned segment at all: the work was not executed, so this stays in
    // the denominator as a miss (CW-386).
    if (measuredCadence === null) continue
    const tolerance = planned.ramp ? 8 : 5
    // Run plans and recordings may each be per leg or in steps per minute.
    const delta =
      measuredCadence * cadenceScale - toCanonicalCadence(planned.cadence, family === 'run')!
    if (Math.abs(delta) <= tolerance) cadenceHits++
  }

  const isAlignmentUncertain = hasUnclaimedEffort(
    workout,
    alignment,
    missedWork
      .filter(({ result }) => result.deltaPct === null || result.deltaPct < 0)
      .map(({ planned }) => ({
        planned,
        minimum:
          resolveComparableTargetBounds(planned, refs)?.start ??
          (resolveComparableTargetValue(planned, refs) ?? 0) * 0.9
      }))
  )

  const workIntervalHitRate =
    scorableWorkSteps > 0 ? round((workHits / scorableWorkSteps) * 100, 1) : null
  const recoveryHitRate =
    scorableRecoverySteps > 0 ? round((recoveryHits / scorableRecoverySteps) * 100, 1) : null
  const cadenceHitRate =
    scorableCadenceSteps > 0 ? round((cadenceHits / scorableCadenceSteps) * 100, 1) : null
  // Laps can be cut differently than the plan, so only the detection shows a skipped interval.
  // Intervals after the end of the recording are not skipped.
  const lastDoneStep = Math.max(
    -1,
    ...comparableActual.map(({ plannedStepIndex }) => plannedStepIndex ?? -1)
  )
  const skippedWork = alignment.pairs.filter(
    ({ planned, actual }) =>
      planned.classification === 'work' && !actual && (planned.stepIndex ?? 0) < lastDoneStep
  )
  const hasSkippedWork = skippedWork.length > 0
  // Most of the set, or a set that was stopped early after reps done as planned
  const doneWork = alignment.pairs.filter(
    ({ planned, actual }) => planned.classification === 'work' && actual
  )
  const doneHits = doneWork.filter(({ planned, actual }) => pairMetric(planned, actual).hit).length
  const stoppedEarly =
    actualWork.length <= doneWork.length && doneHits > 0 && doneHits === doneWork.length
  const followedPlan =
    hasSkippedWork && (skippedWork.length <= plannedWork.length / 2 || stoppedEarly)
  // A recording that ends before the plan does, with the intervals until then done as planned
  // (CW-1364). It has to be shorter by at least half of what is missing, because laps that
  // join two intervals leave intervals over too
  const missingWork = alignment.pairs.filter(
    ({ planned, actual }) => planned.classification === 'work' && !actual
  )
  const secondsOf = (steps: FlattenedPlannedStep[]) =>
    steps.reduce((total, step) => total + step.durationSeconds, 0)
  const missingSeconds = (plannedDuration || secondsOf(plannedSteps)) - actualDuration
  const endedEarly =
    missingSeconds > 0 &&
    missingSeconds >= secondsOf(missingWork.map(({ planned }) => planned)) / 2 &&
    (stoppedEarly ||
      (actualWork.length <= doneWork.length &&
        missingWork.length <= plannedWork.length / 2 &&
        doneHits > 0 &&
        doneHits >= doneWork.length / 2)) &&
    hasPlannedShape(alignment, measure)
  const structureMatched =
    followedPlan ||
    endedEarly ||
    (plannedWork.length > 0 &&
      actualWork.length > 0 &&
      Math.abs(plannedWork.length - actualWork.length) <= 1 &&
      Math.abs(plannedRecovery.length - actualRecovery.length) <= 1)

  const targetOvershootPct =
    overshoots.length > 0
      ? round(overshoots.reduce((a, b) => a + b, 0) / overshoots.length, 1)
      : null
  const targetUndershootPct =
    undershoots.length > 0
      ? round(undershoots.reduce((a, b) => a + b, 0) / undershoots.length, 1)
      : null

  // Some intervals can be too hard and others too easy. What most of them were decides, so that
  // neither one extreme interval nor many just off the target do. A tie goes to the missed ones
  const balance =
    undershoots.filter((delta) => delta >= 8).length -
      overshoots.filter((delta) => delta >= 8).length ||
    -missedWork.reduce((sum, { result }) => sum + (result.deltaPct ?? 0), 0) ||
    (targetUndershootPct ?? 0) - (targetOvershootPct ?? 0)
  const isMostlyBelow = balance >= 0

  let executionClassification: ExecutionClassification = 'as_prescribed'
  if (!structureMatched) executionClassification = 'unstructured_substitution'
  else if (
    (durationVsPlanPct ?? 100) < 85 ||
    hasSkippedWork ||
    (endedEarly && missingWork.length > 0)
  )
    executionClassification = 'shortened'
  else if (plannedWork.length > 0 && scorableWorkSteps === 0)
    executionClassification = 'not_assessable'
  else if ((targetUndershootPct ?? 0) >= 8 && isMostlyBelow)
    executionClassification = 'intensity_reduced'
  else if ((targetOvershootPct ?? 0) >= 8 && !isMostlyBelow)
    executionClassification = 'intensity_inflated'

  return {
    planLinked: true,
    adherenceAssessable: executionClassification !== 'not_assessable',
    adherenceReason:
      executionClassification === 'not_assessable'
        ? 'No planned work interval has a comparable target and measurement.'
        : isAlignmentUncertain
          ? 'The recording has efforts at the target of missed intervals at other times, so some intervals may be compared with the wrong part of it. The hit rate is uncertain.'
          : null,
    intervalAlignmentUncertain: isAlignmentUncertain,
    completionPct,
    durationVsPlanPct,
    workIntervalHitRate,
    workIntervalHitRateReliable:
      scorableWorkSteps >= MIN_RELIABLE_WORK_STEPS &&
      doubtfulWorkSteps === 0 &&
      !isAlignmentUncertain,
    recoveryHitRate,
    cadenceHitRate,
    // Assessable means cadence was prescribed AND at least one prescribed step
    // could actually be measured — not merely that cadence was planned (CW-419).
    cadencePrescribed: cadencePlanned.length > 0,
    cadenceAssessable: scorableCadenceSteps > 0,
    targetOvershootPct,
    targetUndershootPct,
    structureMatched,
    executionClassification
  }
}

function buildPromptDecisionsV2(facts: WorkoutAnalysisFactsV2): Record<string, PromptDecision> {
  const decisions: Record<string, PromptDecision> = {}
  const set = (path: string, include: boolean, reason: string) => {
    decisions[path] = { include, reason }
  }

  set('guardrails.analysisMode', true, 'Keep compatibility analysis mode visible during rollout.')
  set(
    'guardrails.archetype.primaryArchetype',
    true,
    'Primary workout archetype should guide interpretation.'
  )
  set(
    'guardrails.archetype.executionEnvironment',
    true,
    'Execution environment changes how pacing discipline should be judged.'
  )
  set(
    'guardrails.archetype.primaryMetric',
    true,
    'Primary metric tells the AI which signal family should lead the analysis.'
  )
  set(
    'guardrails.archetype.sessionSteadiness',
    true,
    'Session steadiness controls decoupling and pacing interpretation.'
  )
  set('guardrails.telemetry.hrUsable', true, 'HR usability must always be explicit.')
  set(
    'guardrails.telemetry.hrArtifactSeverity',
    facts.guardrails.telemetry.hrArtifactSeverity !== 'none',
    facts.guardrails.telemetry.hrArtifactSeverity !== 'none'
      ? 'HR artifact severity explains telemetry suppression.'
      : 'No HR artifact severity needs to be shown.'
  )
  set(
    'guardrails.telemetry.powerSourceType',
    facts.guardrails.telemetry.powerSourceType !== 'unknown',
    'Power provenance affects how strongly power claims can be made.'
  )
  set(
    'guardrails.telemetry.powerAbsoluteUsable',
    true,
    'The prompt needs to know whether absolute power benchmarking is allowed.'
  )
  set(
    'guardrails.telemetry.powerRelativeUsable',
    true,
    'Relative power usability helps preserve trend analysis when absolute power is uncertain.'
  )
  set(
    'guardrails.telemetry.paceUsable',
    facts.guardrails.telemetry.paceUsable,
    facts.guardrails.telemetry.paceUsable
      ? 'Pace can be trusted as a leading metric.'
      : 'No pace signal is available.'
  )
  set(
    'guardrails.telemetry.gpsConfidence',
    facts.guardrails.telemetry.paceUsable,
    facts.guardrails.telemetry.paceUsable
      ? 'GPS/pace confidence calibrates how strongly to interpret pacing.'
      : 'GPS confidence is irrelevant without pace.'
  )
  set(
    'guardrails.telemetry.lrBalanceUsable',
    true,
    'The prompt should know whether L/R balance is safe to use.'
  )
  set(
    'guardrails.telemetry.lrInterpretationMode',
    true,
    'L/R interpretation mode explains how balance data was handled.'
  )
  set('guardrails.erg.detected', true, 'ERG detection changes pacing judgment.')
  set(
    'guardrails.erg.powerControlMode',
    facts.guardrails.erg.powerControlMode !== 'unknown',
    'Trainer control mode provides environment context when known.'
  )
  set(
    'guardrails.suppressions',
    facts.guardrails.suppressions.length > 0,
    facts.guardrails.suppressions.length > 0
      ? 'Suppression reasons must be explicit in the prompt.'
      : 'No suppressions need to be shown.'
  )

  set(
    'adherence.planLinked',
    facts.adherence.planLinked,
    'Plan linkage is essential context for execution analysis.'
  )
  set(
    'adherence.adherenceAssessable',
    facts.adherence.planLinked,
    'The model must know whether adherence claims are defensible.'
  )
  set(
    'adherence.adherenceReason',
    Boolean(facts.adherence.adherenceReason),
    'A reason is useful when adherence cannot be assessed precisely.'
  )
  set(
    'adherence.completionPct',
    facts.adherence.completionPct !== null,
    'Completion percentage provides a compact summary of plan completion.'
  )
  set(
    'adherence.durationVsPlanPct',
    facts.adherence.durationVsPlanPct !== null,
    'Duration variance is a core adherence signal.'
  )
  set(
    'adherence.workIntervalHitRate',
    facts.adherence.workIntervalHitRate !== null,
    'Work interval hit rate is the core structured adherence metric.'
  )
  set(
    'adherence.recoveryHitRate',
    facts.adherence.recoveryHitRate !== null,
    'Recovery hit rate helps judge complete execution, not just hard efforts.'
  )
  set(
    'adherence.cadenceHitRate',
    facts.adherence.cadenceHitRate !== null,
    'Cadence hit rate summarizes how often prescribed cadence was respected.'
  )
  set(
    'adherence.cadenceAssessable',
    facts.adherence.cadencePrescribed,
    // Surfaced whenever cadence was prescribed, including when false: a cadence-targeted plan ridden
    // without a cadence sensor now yields `cadenceHitRate: null`, and the
    // narrative must be able to say "cadence was not assessable" instead of
    // silently dropping cadence or implying zero compliance (CW-419).
    'The model must know whether cadence prescriptions could be assessed at all; false means prescribed cadence was not measured, never that the athlete ignored it.'
  )
  set(
    'adherence.targetOvershootPct',
    facts.adherence.targetOvershootPct !== null,
    'Overshoot quantifies intensity inflation when present.'
  )
  set(
    'adherence.targetUndershootPct',
    facts.adherence.targetUndershootPct !== null,
    'Undershoot quantifies intensity reduction when present.'
  )
  set(
    'adherence.structureMatched',
    facts.adherence.planLinked,
    'Structure matching distinguishes faithful execution from substitution.'
  )
  set(
    'adherence.executionClassification',
    facts.adherence.planLinked,
    'Execution classification is the highest-level adherence summary.'
  )

  set(
    'performanceSignals.decoupling.interpretable',
    true,
    'The prompt must know whether classic decoupling can be discussed.'
  )
  set(
    'performanceSignals.applicability.lateSessionFade.applicable',
    !facts.performanceSignals.applicability.lateSessionFade.applicable,
    'Show non-applicability when fade should not be interpreted.'
  )
  set(
    'performanceSignals.applicability.lateSessionFade.reason',
    !facts.performanceSignals.applicability.lateSessionFade.applicable &&
      Boolean(facts.performanceSignals.applicability.lateSessionFade.reason),
    'A reason is useful when late-session fade is not applicable.'
  )
  set(
    'performanceSignals.applicability.executionStability.applicable',
    !facts.performanceSignals.applicability.executionStability.applicable,
    'Show non-applicability when execution stability should not drive feedback.'
  )
  set(
    'performanceSignals.applicability.executionStability.reason',
    !facts.performanceSignals.applicability.executionStability.applicable &&
      Boolean(facts.performanceSignals.applicability.executionStability.reason),
    'A reason is useful when execution stability is unavailable or inapplicable.'
  )
  set(
    'performanceSignals.applicability.repeatability.applicable',
    !facts.performanceSignals.applicability.repeatability.applicable,
    'Show non-applicability when repeatability should not be inferred.'
  )
  set(
    'performanceSignals.applicability.repeatability.reason',
    !facts.performanceSignals.applicability.repeatability.applicable &&
      Boolean(facts.performanceSignals.applicability.repeatability.reason),
    'A reason is useful when repeatability is unavailable or inapplicable.'
  )
  set(
    'performanceSignals.applicability.cadenceDrift.applicable',
    !facts.performanceSignals.applicability.cadenceDrift.applicable,
    'Show non-applicability when cadence drift cannot be trusted.'
  )
  set(
    'performanceSignals.applicability.cadenceDrift.reason',
    !facts.performanceSignals.applicability.cadenceDrift.applicable &&
      Boolean(facts.performanceSignals.applicability.cadenceDrift.reason),
    'A reason is useful when cadence drift is unavailable or inapplicable.'
  )
  set(
    'performanceSignals.applicability.cadenceStability.applicable',
    !facts.performanceSignals.applicability.cadenceStability.applicable,
    'Show non-applicability when cadence stability cannot be trusted.'
  )
  set(
    'performanceSignals.applicability.cadenceStability.reason',
    !facts.performanceSignals.applicability.cadenceStability.applicable &&
      Boolean(facts.performanceSignals.applicability.cadenceStability.reason),
    'A reason is useful when cadence stability is unavailable or inapplicable.'
  )
  set(
    'performanceSignals.applicability.pacingDrift.applicable',
    !facts.performanceSignals.applicability.pacingDrift.applicable,
    'Show non-applicability when pacing drift should not be interpreted.'
  )
  set(
    'performanceSignals.applicability.pacingDrift.reason',
    !facts.performanceSignals.applicability.pacingDrift.applicable &&
      Boolean(facts.performanceSignals.applicability.pacingDrift.reason),
    'A reason is useful when pacing drift is unavailable or inapplicable.'
  )
  set(
    'performanceSignals.decoupling.reason',
    Boolean(facts.performanceSignals.decoupling.reason),
    'A reason is useful when decoupling is suppressed.'
  )
  set(
    'performanceSignals.decoupling.effective',
    facts.performanceSignals.decoupling.interpretable &&
      facts.performanceSignals.decoupling.effective !== null,
    'Decoupling value is only useful when interpretable.'
  )
  set(
    'performanceSignals.decoupling.direction',
    facts.performanceSignals.decoupling.interpretable &&
      facts.performanceSignals.decoupling.direction !== 'unknown',
    'Decoupling direction is only useful when interpretable.'
  )
  set(
    'performanceSignals.durability.lateSessionFadePct',
    facts.performanceSignals.durability.lateSessionFadePct !== null,
    'Late-session fade helps the AI talk about durability.'
  )
  set(
    'performanceSignals.durability.firstVsLastIntervalDeltaPct',
    facts.performanceSignals.durability.firstVsLastIntervalDeltaPct !== null,
    'First-vs-last interval delta supports repeatability analysis.'
  )
  set(
    'performanceSignals.durability.recoveryTrendScore',
    facts.performanceSignals.durability.recoveryTrendScore !== null,
    'Recovery trend score helps with fatigue interpretation.'
  )
  set(
    'performanceSignals.durability.executionStabilityScore',
    facts.performanceSignals.durability.executionStabilityScore !== null,
    facts.performanceSignals.applicability.executionStability.reason ??
      'Execution stability adds high-signal pacing consistency context.'
  )
  set(
    'performanceSignals.durability.repeatabilityScore',
    facts.performanceSignals.durability.repeatabilityScore !== null,
    'Repeatability helps the model describe interval-to-interval consistency.'
  )
  set(
    'performanceSignals.zones.dominantPowerZone',
    facts.performanceSignals.zones.dominantPowerZone !== null,
    'Dominant power zone gives concise intensity distribution context.'
  )
  set(
    'performanceSignals.zones.dominantHrZone',
    facts.performanceSignals.zones.dominantHrZone !== null,
    'Dominant HR zone gives concise physiological distribution context.'
  )
  set(
    'performanceSignals.zones.timeAboveThresholdPct',
    facts.performanceSignals.zones.timeAboveThresholdPct !== null,
    'Time above threshold helps characterize workout strain.'
  )
  set(
    'performanceSignals.sportSpecific.cadenceDriftPct',
    facts.performanceSignals.sportSpecific.cadenceDriftPct !== null,
    'Cadence drift is useful when available.'
  )
  set(
    'performanceSignals.sportSpecific.cadenceStabilityScore',
    facts.performanceSignals.sportSpecific.cadenceStabilityScore !== null,
    'Cadence stability adds sport-specific execution context.'
  )
  set(
    'performanceSignals.sportSpecific.torqueProfile',
    facts.performanceSignals.sportSpecific.torqueProfile !== 'unknown',
    'Torque profile is useful for cycling-specific execution analysis.'
  )
  set(
    'performanceSignals.sportSpecific.pacingDriftPct',
    facts.performanceSignals.sportSpecific.pacingDriftPct !== null,
    'Pacing drift is useful for running-specific execution analysis.'
  )

  set(
    'confidence.debugMeta.computedFrom',
    false,
    'Input provenance is for UI/debugging, not the prompt.'
  )
  set(
    'confidence.debugMeta.unavailableInputs',
    false,
    'Missing input inventory is for UI/debugging, not the prompt.'
  )
  set(
    'confidence.debugMeta.suppressedMetrics',
    facts.confidence.debugMeta.suppressedMetrics.length > 0,
    'Suppressed metrics list explains what the prompt must not infer.'
  )
  set(
    'confidence.overall',
    true,
    'Overall confidence calibrates how strongly the AI should state conclusions.'
  )

  return decisions
}

export function buildWorkoutAnalysisFactsV2({
  workout,
  sportSettings,
  plannedWorkout,
  userProfile
}: BuildWorkoutAnalysisFactsOptions): WorkoutAnalysisFactsV2 {
  const computedFrom = ['workout.summary']
  const unavailableInputs: string[] = []
  const suppressedMetrics: string[] = []

  if (workout?.rawJson) computedFrom.push('workout.rawJson')
  else unavailableInputs.push('workout.rawJson')

  if (workout?.streams) computedFrom.push('workout.streams')
  else unavailableInputs.push('workout.streams')

  if (plannedWorkout) computedFrom.push('plannedWorkout')
  else unavailableInputs.push('plannedWorkout')

  if (sportSettings) computedFrom.push('sportSettings')
  else unavailableInputs.push('sportSettings')

  if (userProfile) computedFrom.push('userProfile')
  else unavailableInputs.push('userProfile')

  const {
    family,
    hrStats,
    powerSourceType,
    powerAbsoluteUsable,
    powerRelativeUsable,
    hasPace,
    analysisMode
  } = deriveSharedAnalysisSignals(workout)
  const refs = resolveIntervalRefs(workout, sportSettings, userProfile ?? workout?.user)
  const warmupExcludedMinutes = decouplingWarmupMinutes(sportSettings)
  const erg = detectErg(workout, plannedWorkout)
  const lrBalance = deriveLrBalance(workout)
  const motionPattern = deriveMotionPattern(workout)
  const { intervals: actualIntervals } = resolveActualIntervals(workout, plannedWorkout, refs)
  const archetype = classifyArchetype({
    actualIntervals,
    workout,
    family,
    analysisMode,
    erg,
    plannedWorkout,
    powerSourceType,
    hrUsable: hrStats.usable,
    motionPattern,
    refs
  })
  const decoupling = deriveDecouplingV2({
    workout,
    family,
    hrUsable: hrStats.usable,
    warmupExcludedMinutes,
    archetype,
    motionPattern
  })

  if (!hrStats.usable)
    suppressedMetrics.push(
      'Heart-rate-derived interpretation suppressed because HR telemetry is unreliable.'
    )
  if (!powerAbsoluteUsable && powerRelativeUsable)
    suppressedMetrics.push(
      'Absolute power benchmarking suppressed because power provenance is uncertain.'
    )
  if (!decoupling.interpretable)
    suppressedMetrics.push(decoupling.reason || 'Classic decoupling interpretation suppressed.')
  if (lrBalance.interpretationMode === 'disabled')
    suppressedMetrics.push(lrBalance.correctionReason || 'L/R balance interpretation suppressed.')
  if (lrBalance.interpretationMode === 'corrected')
    suppressedMetrics.push('L/R balance channels were corrected before interpretation.')
  if (erg.detected)
    suppressedMetrics.push('Pacing discipline should be judged with ERG trainer control in mind.')
  if (motionPattern.stopGoLikely)
    suppressedMetrics.push(
      'Stop-and-go motion pattern detected; do not criticize lack of constant pace or invent steady-state drift narratives.'
    )

  // Same usability verdicts the guardrail telemetry below publishes, so adherence
  // scores a planned step on the metric the prompt is told to lead with (CW-397).
  const metricUsability: MetricUsability = {
    hr: hrStats.usable && inferHrArtifactSeverity(hrStats) !== 'high',
    power: powerAbsoluteUsable || powerRelativeUsable,
    // Same CW-437 gate the prompt side applies, through the same helper, so
    // adherence and the prompt cannot disagree about whether pace may lead.
    pace: hasPace && mayPaceLeadTheAnalysis(family)
  }
  const adherence = deriveAdherence({
    actualIntervals,
    workout,
    plannedWorkout,
    family,
    refs,
    metricOrder: resolveAdherenceMetricOrder(
      sportSettings?.loadPreference,
      metricUsability,
      archetype.primaryMetric
    ),
    // `primaryTarget` is stamped onto every persisted structured workout by
    // `normalizeStructuredWorkoutForPersistence`, from the athlete's HR-first
    // `loadPreference`. Without this list `resolvePlannedStepMetric` would honour
    // that stamp and score on a demoted metric anyway, which is how the CW-397
    // adherence fix originally missed every plan the app actually writes.
    demotedMetrics: (['heartRate', 'pace', 'power'] as MetricTarget[]).filter(
      (metric) =>
        !(metric === 'heartRate'
          ? metricUsability.hr
          : metric === 'pace'
            ? metricUsability.pace
            : metricUsability.power)
    ),
    powerIsMeasured: powerAbsoluteUsable
  })
  // One comparable-rep resolution, shared by every rep-scoped signal, so the
  // durability and sport-specific blocks cannot disagree about which segments
  // count as this session's reps (CW-393).
  const repScope = resolveRepScope({
    actualIntervals,
    workout,
    plannedWorkout,
    family,
    refs,
    archetype
  })
  if (repScope.active && repScope.reason) {
    suppressedMetrics.push(repScope.reason)
  }

  const plannedRecoveryTail = hasTerminalRecoveryPhase(
    workout,
    plannedWorkout,
    refs,
    actualIntervals
  )

  // Only relevant while fade is read off the tail of the session. A rep-scoped
  // fade compares rep to rep and never looks at the cooldown, so repeating this
  // caution there would contradict a number that is now trustworthy (CW-393).
  if (plannedRecoveryTail && !repScope.active) {
    suppressedMetrics.push(
      'Late-session fade should not be penalized because the workout ends with a planned recovery/cooldown phase.'
    )
  }

  const { durability, gates: durabilityGates } = deriveDurabilitySignals({
    workout,
    family,
    suppressLateFade: plannedRecoveryTail,
    repScope
  })
  const { sportSpecific, gates: sportSpecificGates } = deriveSportSpecificSignals({
    workout,
    family,
    archetype,
    motionPattern,
    repScope
  })
  const applicability = deriveSignalApplicability({
    workout,
    family,
    archetype,
    motionPattern,
    durability,
    sportSpecific,
    gates: { ...durabilityGates, ...sportSpecificGates }
  })
  const zoneTimes = currentZoneTimes(
    workout?.streams ?? {},
    { ...sportSettings, hrZones: refs.hrZones, powerZones: refs.powerZones },
    workout?.type
  )
  const currentHrZoneTimes = hrStats.usable ? zoneTimes.hrZoneTimes : null

  const performanceSignals: WorkoutAnalysisFactsV2['performanceSignals'] = {
    applicability,
    decoupling,
    durability,
    zones: {
      dominantPowerZone: getZoneDominance(zoneTimes.powerZoneTimes, 'Z'),
      dominantHrZone: getZoneDominance(currentHrZoneTimes, 'HRZ'),
      timeAboveThresholdPct:
        (hasPowerZonesOfItsSport(workout?.type, sportSettings)
          ? getTimeAboveThresholdPct(
              workout?.streams?.time,
              measuredPower(workout?.streams ?? {}),
              refs.ftp
            )
          : null) ??
        (hrStats.usable
          ? getTimeAboveThresholdPct(
              workout?.streams?.time,
              workout?.streams?.heartrate,
              refs.lthr,
              isValidHeartRate
            )
          : null)
    },
    sportSpecific
  }

  const guardrails: WorkoutAnalysisFactsV2['guardrails'] = {
    analysisMode,
    archetype,
    telemetry: {
      hrUsable: hrStats.usable,
      hrArtifactSeverity: inferHrArtifactSeverity(hrStats),
      hrZeroRatio: hrStats.zeroRatio,
      hrMissingRatio: hrStats.missingRatio,
      powerSourceType,
      powerSourceConfidence:
        powerSourceType === 'measured'
          ? 'high'
          : powerSourceType === 'estimated'
            ? 'medium'
            : 'low',
      powerAbsoluteUsable,
      powerRelativeUsable,
      paceUsable: hasPace,
      gpsConfidence: inferPaceConfidence(workout, family),
      lrBalanceUsable: lrBalance.interpretationMode !== 'disabled',
      lrInterpretationMode: lrBalance.interpretationMode
    },
    erg,
    lrBalance,
    suppressions: suppressedMetrics
  }

  const guardrailsConfidence = rateConfidence(
    [
      guardrails.telemetry.hrUsable,
      guardrails.telemetry.powerSourceType !== 'unknown',
      guardrails.telemetry.paceUsable,
      archetype.confidence !== 'low'
    ].filter(Boolean).length / 4
  )
  const adherenceConfidence = !adherence.planLinked
    ? 'medium'
    : adherence.adherenceAssessable
      ? adherence.intervalAlignmentUncertain
        ? 'low'
        : 'high'
      : adherence.executionClassification === 'unstructured_substitution'
        ? 'medium'
        : 'low'
  const performanceConfidence = rateConfidence(
    [
      performanceSignals.decoupling.interpretable,
      performanceSignals.durability.lateSessionFadePct !== null,
      // Not scoring a continuous run is a choice, not missing data
      performanceSignals.durability.executionStabilityScore !== null ||
        durabilityGates.executionStability === CONTINUOUS_RUN_STABILITY_GATE,
      performanceSignals.durability.repeatabilityScore !== null
    ].filter(Boolean).length / 4
  )

  const facts: WorkoutAnalysisFactsV2 = {
    guardrails,
    adherence,
    performanceSignals,
    confidence: {
      overall: rateConfidence(
        [
          guardrailsConfidence === 'high' ? 1 : guardrailsConfidence === 'medium' ? 0.6 : 0.2,
          adherenceConfidence === 'high' ? 1 : adherenceConfidence === 'medium' ? 0.6 : 0.2,
          performanceConfidence === 'high' ? 1 : performanceConfidence === 'medium' ? 0.6 : 0.2
        ].reduce((sum, value) => sum + value, 0) / 3
      ),
      guardrails: guardrailsConfidence,
      adherence: adherenceConfidence,
      performanceSignals: performanceConfidence,
      debugMeta: {
        factVersion: 'v2',
        computedFrom,
        unavailableInputs,
        suppressedMetrics,
        promptDecisions: {}
      }
    }
  }

  facts.confidence.debugMeta.promptDecisions = buildPromptDecisionsV2(facts)
  return facts
}
