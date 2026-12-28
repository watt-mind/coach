import { hasEditedTss } from '../../shared/training-load'
import { isAnalysisOutdated } from '../../shared/analysis-status'
import { isMaxHeartRateUnit } from '../../shared/heart-rate-units'
import { readTarget } from '../../shared/planned-step-reading'
import {
  hasOwnFtp,
  normalizeWorkoutSport,
  usesGeneralFtp
} from '../../shared/workout-support-matrix'
import { pickWorkoutZones } from '../../shared/workout-zones'
import { readPlanAdherence } from '../../shared/plan-adherence'
import { resolveShareTokenAccessMode } from './public-plans'
import { withoutRecordFigures } from './report-records'

function pickFields<T extends Record<string, unknown>>(
  source: T,
  keys: readonly (keyof T & string)[]
): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const key of keys) {
    if (key in source) {
      result[key] = source[key]
    }
  }
  return result
}

export function sanitizeSharedNutrition(nutrition: Record<string, unknown>) {
  const {
    userId: _userId,
    rawJson: _rawJson,
    sourcePrecedence: _sourcePrecedence,
    isChainValid: _isChainValid,
    startingGlycogenPercentage: _startingGlycogenPercentage,
    startingFluidDeficit: _startingFluidDeficit,
    endingGlycogenPercentage: _endingGlycogenPercentage,
    endingFluidDeficit: _endingFluidDeficit,
    hydrationResetAt: _hydrationResetAt,
    isManualLock: _isManualLock,
    notes: _notes,
    notesUpdatedAt: _notesUpdatedAt,
    feedback: _feedback,
    feedbackText: _feedbackText,
    ...safe
  } = nutrition

  return safe
}

/** What the shared workout page and its charts read. */
const SHARED_WORKOUT_FIELDS = [
  'id',
  'date',
  'title',
  'description',
  'type',
  'source',
  'deviceName',
  'durationSec',
  'distanceMeters',
  'averageSpeed',
  'averageWatts',
  'maxWatts',
  'normalizedPower',
  'weightedAvgWatts',
  'averageHr',
  'maxHr',
  'averageCadence',
  'maxCadence',
  'tss',
  'trainingLoad',
  'hrLoad',
  'ctl',
  'atl',
  'ftp',
  'variabilityIndex',
  'efficiencyFactor',
  'decoupling',
  'powerHrRatio',
  'polarizationIndex',
  'lrBalance',
  'rpe',
  'sessionRpe',
  'feel',
  'trimp',
  'avgTemp',
  'trainer',
  'overallScore',
  'technicalScore',
  'effortScore',
  'pacingScore',
  'executionScore',
  'aiAnalysisJson'
] as const

const SHARED_WORKOUT_RELATION_FIELDS = {
  user: ['name', 'image', 'distanceUnits', 'temperatureUnits', 'timezone'],
  oauthApp: ['name', 'sourceName'],
  plannedWorkout: ['id', 'title', 'type', 'durationSec'],
  planAdherence: ['overallScore', 'summary', 'deviations', 'recommendations', 'analyzedAt']
} as const

/** Allowlisted WORKOUT payload for public share links. */
export function sanitizeSharedWorkout(record: Record<string, unknown>) {
  const workout: Record<string, any> = {
    ...record,
    ...(record.planAdherence
      ? { planAdherence: readPlanAdherence(record.planAdherence).result }
      : {})
  }
  const shared: Record<string, any> = pickFields(workout, SHARED_WORKOUT_FIELDS)
  if (workout.tss === 0) shared.tssEdited = hasEditedTss(workout)
  shared.hasStreams = Boolean(workout.streams)
  // The page offers the pacing chart by this; the readings come from the streams endpoint
  shared.hasVelocity = workout.streams?.hasVelocity === true
  for (const [relation, fields] of Object.entries(SHARED_WORKOUT_RELATION_FIELDS)) {
    if (!(relation in workout)) continue
    const value = workout[relation] as Record<string, unknown> | null
    shared[relation] = value ? pickFields(value, fields) : null
  }
  // The page says that the assessment describes an earlier version of the workout
  if (isAnalysisOutdated(record)) shared.analysisOutdated = true
  return shared
}

const SHARED_WELLNESS_FIELDS = [
  'id',
  'date',
  'hrv',
  'hrvSdnn',
  'restingHr',
  'avgSleepingHr',
  'sleepSecs',
  'sleepHours',
  'sleepScore',
  'sleepQuality',
  'sleepDeepSecs',
  'sleepRemSecs',
  'sleepLightSecs',
  'sleepAwakeSecs',
  'readiness',
  'recoveryScore',
  'soreness',
  'fatigue',
  'stress',
  'mood',
  'motivation',
  'weight',
  'spO2',
  'ctl',
  'atl',
  'tsb',
  'createdAt',
  'updatedAt',
  'respiration',
  'vo2max',
  'restingCaloriesBurned',
  'activeCaloriesBurned',
  'totalCaloriesBurned',
  'steps',
  'distanceMeters',
  'exerciseMinutes',
  'floors',
  'aiAnalysisJson'
] as const

/** Allowlisted fields safe for unauthenticated WELLNESS share pages (metrics + AI summary). */
export function sanitizeSharedWellness(wellness: Record<string, unknown>) {
  return {
    ...pickFields(wellness, SHARED_WELLNESS_FIELDS),
    // Garmin has to be credited wherever its data is shown; other sources stay private.
    ...(wellness.lastSource === 'garmin' ? { garminCredit: true } : {})
  }
}

const SHARED_REPORT_FIELDS = [
  'id',
  'type',
  'status',
  'createdAt',
  'updatedAt',
  'dateRangeStart',
  'dateRangeEnd',
  'analysisJson',
  'markdown',
  'suggestions',
  'overallScore',
  'trainingLoadScore',
  'recoveryScore',
  'progressScore',
  'consistencyScore',
  'trainingLoadExplanation',
  'recoveryBalanceExplanation',
  'progressTrendExplanation',
  'adaptationReadinessExplanation',
  'injuryRiskExplanation'
] as const

/** Allowlisted REPORT / ATHLETE_PROFILE payload for public share links. */
export function sanitizeSharedReport(report: Record<string, unknown>) {
  const shared = pickFields(report, SHARED_REPORT_FIELDS)
  return { ...shared, analysisJson: withoutRecordFigures(report.analysisJson) }
}

const SHARED_PLAN_WORKOUT_FIELDS = [
  'id',
  'date',
  'dayIndex',
  'weekIndex',
  'title',
  'description',
  'type',
  'category',
  'durationSec',
  'distanceMeters',
  'tss',
  'workIntensity',
  'completed',
  'completionStatus',
  'structuredWorkout',
  'targetArea',
  'fuelingStrategy',
  'startTime',
  'trainingWeekId',
  'shareToken'
] as const

export function sanitizeSharedPlanWorkout(workout: Record<string, unknown>) {
  const shared = pickFields(workout, SHARED_PLAN_WORKOUT_FIELDS)
  const structure = shared.structuredWorkout
  if (structure && typeof structure === 'object') {
    const {
      zoneProfileSnapshot: _zoneProfileSnapshot,
      loadRating: _loadRating,
      ...rest
    } = structure as any
    shared.structuredWorkout = rest
  }
  return shared
}

/**
 * The author's thresholds and zones that the targets of these steps are drawn against, as sport
 * settings for the chart. Only what the chart needs for these steps leaves the captured settings.
 */
function chartThresholds(workout: Record<string, any>) {
  const captured =
    workout.lastGenerationSettingsSnapshot ||
    workout.generationSettingsSnapshot ||
    workout.createdFromSettingsSnapshot
  const profile = workout.structuredWorkout?.zoneProfileSnapshot
  const used = new Set<string>()
  const targeted = new Set<'power' | 'heartRate' | 'pace'>()
  const isSwim = normalizeWorkoutSport(workout.type) === 'swim'
  // A target that is a share of the threshold is drawn without knowing it.
  const unitsOf = (target: any, metric: 'power' | 'heartRate', stepType: unknown) =>
    String(readTarget(target, metric, stepType)?.units || '').toLowerCase()
  const collect = (steps: any) => {
    for (const step of Array.isArray(steps) ? steps : []) {
      const powerUnits = unitsOf(step?.power, 'power', step?.type)
      const heartRateUnits = unitsOf(step?.heartRate || step?.hr, 'heartRate', step?.type)
      const isMaxHr = isMaxHeartRateUnit(heartRateUnits)
      if (/^w(atts)?$|zone/.test(powerUnits)) used.add('ftp')
      if (/^bpm$|zone/.test(heartRateUnits) || isMaxHr) used.add('lthr')
      if (isMaxHr) used.add('maxHr')
      if (step?.power) targeted.add('power')
      if (step?.heartRate || step?.hr) targeted.add('heartRate')
      if (step?.pace) targeted.add('pace')
      if (step?.pace || (isSwim && step?.distance)) used.add('thresholdPace')
      collect(step?.steps)
    }
  }
  collect(workout.structuredWorkout?.steps)

  const known: Record<string, unknown> = {
    ftp: profile?.power?.thresholdWatts,
    lthr: profile?.heartRate?.thresholdBpm
  }
  // As for the author: another sport does not take a captured cycling FTP.
  const isForeignFtp =
    !usesGeneralFtp(workout.type) && captured?.profile && !hasOwnFtp(captured.profile)
  const zoneProfile = isForeignFtp
    ? { ...profile, power: { ...profile?.power, thresholdWatts: null } }
    : profile
  const valueOf = (key: string) => {
    if (key === 'ftp' && isForeignFtp) return 0
    const value = Number(captured?.thresholds?.[key] || captured?.[key] || known[key])
    return used.has(key) && value > 0 ? value : 0
  }

  const settings: Record<string, unknown> = {}
  if (used.has('maxHr') && valueOf('maxHr')) settings.maxHr = valueOf('maxHr')
  for (const [metric, key, zonesKey] of [
    ['power', 'ftp', 'powerZones'],
    ['heartRate', 'lthr', 'hrZones']
  ] as const) {
    if (!targeted.has(metric)) continue
    // The same choice the chart makes: a completed workout keeps the threshold it was done with.
    const picked = pickWorkoutZones(metric, { workout, zoneProfile })
    const threshold = picked.threshold || valueOf(key)
    if (threshold > 0) settings[key] = threshold
    if (picked.zones.length && (threshold > 0 || used.has(key))) settings[zonesKey] = picked.zones
  }
  if (used.has('thresholdPace')) {
    // Pace targets are speeds, which refer to the threshold stored with them.
    const thresholdPace = Number(profile?.pace?.thresholdMps) || valueOf('thresholdPace')
    if (thresholdPace > 0) settings.thresholdPace = thresholdPace
  }
  if (targeted.has('pace') && profile?.pace?.ranges?.length) {
    settings.paceZones = profile.pace.ranges
  }
  return Object.keys(settings).length ? settings : null
}

/** A plan workout on a public page, where the chart has no settings of the author. */
export function sanitizePublicPlanWorkout(workout: Record<string, unknown>) {
  const shared = sanitizeSharedPlanWorkout(workout)
  const thresholds = chartThresholds(workout)
  return thresholds ? { ...shared, chartThresholds: thresholds } : shared
}

function sanitizeSharedPlanGoal(goal: unknown) {
  if (!goal || typeof goal !== 'object') return null
  const { title } = goal as Record<string, unknown>
  return title === undefined ? null : { title }
}

/** The nested context the shared planned-workout page shows: week, block and goal title. */
function sanitizeSharedWorkoutContext(trainingWeek: unknown) {
  if (!trainingWeek || typeof trainingWeek !== 'object') return null
  const week = trainingWeek as Record<string, any>
  const block = week.block
  return {
    ...pickFields(week, ['weekNumber', 'focus']),
    block: block
      ? {
          ...pickFields(block, ['name', 'primaryFocus']),
          plan: block.plan ? { goal: sanitizeSharedPlanGoal(block.plan.goal) } : null
        }
      : null
  }
}

export function sanitizeSharedPlannedWorkout(
  workout: Record<string, unknown>,
  accessMode?: string | null
) {
  const shared = sanitizePublicPlanWorkout(workout)
  if ('trainingWeek' in workout) {
    shared.trainingWeek = sanitizeSharedWorkoutContext(workout.trainingWeek)
  }

  if (resolveShareTokenAccessMode(accessMode) === 'FULL') {
    return shared
  }

  const {
    structuredWorkout: _structuredWorkout,
    description: _description,
    shareToken: _shareToken,
    chartThresholds: _chartThresholds,
    ...preview
  } = shared

  return {
    ...preview,
    previewMode: true
  }
}

const SHARED_TRAINING_PLAN_FIELDS = [
  'id',
  'goalId',
  'startDate',
  'targetDate',
  'strategy',
  'status',
  'currentBlockId',
  'createdAt',
  'updatedAt',
  'description',
  'isTemplate',
  'isPublic',
  'slug',
  'visibility',
  'accessState',
  'primarySport',
  'sportSubtype',
  'difficulty',
  'skillLevel',
  'planLanguage',
  'daysPerWeek',
  'weeklyVolumeBand',
  'goalLabel',
  'equipmentTags',
  'publicHeadline',
  'publicDescription',
  'methodology',
  'whoItsFor',
  'faq',
  'extraContent',
  'isFeatured',
  'name',
  'activityTypes',
  'recoveryRhythm'
] as const

/**
 * Sanitize TRAINING_PLAN rows returned by GET /api/share/[token].
 * Primary UI uses /api/public/plans/access/[token]; this path still must not
 * leak userId, private notes, or sync/internal workout fields.
 */
export function sanitizeSharedTrainingPlan(plan: Record<string, unknown>) {
  const { goal, blocks } = plan

  const sanitizedBlocks = Array.isArray(blocks)
    ? blocks.map((block) => {
        if (!block || typeof block !== 'object') return block
        const blockRecord = block as Record<string, unknown>
        const weeks = Array.isArray(blockRecord.weeks)
          ? blockRecord.weeks.map((week) => {
              if (!week || typeof week !== 'object') return week
              const weekRecord = week as Record<string, unknown>
              const workouts = Array.isArray(weekRecord.workouts)
                ? weekRecord.workouts.map((workout) =>
                    workout && typeof workout === 'object'
                      ? sanitizePublicPlanWorkout(workout as Record<string, unknown>)
                      : workout
                  )
                : weekRecord.workouts
              return { ...weekRecord, workouts }
            })
          : blockRecord.weeks
        return { ...blockRecord, weeks }
      })
    : blocks

  return {
    ...pickFields(plan, SHARED_TRAINING_PLAN_FIELDS),
    goal: sanitizeSharedPlanGoal(goal),
    blocks: sanitizedBlocks
  }
}
