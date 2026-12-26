import { isAnalysisOutdated, WITHOUT_ANALYSIS_SCORES } from '../../shared/analysis-status'
import { readPlanAdherence } from '../../shared/plan-adherence'
import { resolveShareTokenAccessMode } from './public-plans'
import { WHOLE_NUMBER_OFFSET } from './stream-plausibility'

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
  user: ['name', 'image'],
  oauthApp: ['name', 'sourceName'],
  plannedWorkout: ['id', 'title', 'type', 'durationSec'],
  planAdherence: ['overallScore', 'summary', 'deviations', 'recommendations', 'analyzedAt'],
  streams: ['time', 'heartrate', 'watts', 'hrZoneTimes', 'powerZoneTimes']
} as const

const hasReadings = (stream: unknown) =>
  Array.isArray(stream) && stream.some((value) => Number(value) > WHOLE_NUMBER_OFFSET)

/** Allowlisted WORKOUT payload for public share links. */
export function sanitizeSharedWorkout(record: Record<string, unknown>) {
  const workout: Record<string, any> = {
    ...record,
    // Visitors cannot tell that an assessment describes an earlier version of the workout
    ...(isAnalysisOutdated(record) ? { ...WITHOUT_ANALYSIS_SCORES, aiAnalysisJson: null } : {}),
    ...(record.planAdherence
      ? { planAdherence: readPlanAdherence(record.planAdherence).result }
      : {})
  }
  const shared: Record<string, any> = pickFields(workout, SHARED_WORKOUT_FIELDS)
  for (const [relation, fields] of Object.entries(SHARED_WORKOUT_RELATION_FIELDS)) {
    if (!(relation in workout)) continue
    const value = workout[relation] as Record<string, unknown> | null
    shared[relation] = value ? pickFields(value, fields) : null
  }
  // The page offers the pacing chart by this; the readings come from the streams endpoint
  if (shared.streams && hasReadings(workout.streams.velocity)) shared.streams.hasVelocity = true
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
  return pickFields(report, SHARED_REPORT_FIELDS)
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
  return pickFields(workout, SHARED_PLAN_WORKOUT_FIELDS)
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
  const shared = sanitizeSharedPlanWorkout(workout)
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
                      ? sanitizeSharedPlanWorkout(workout as Record<string, unknown>)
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
