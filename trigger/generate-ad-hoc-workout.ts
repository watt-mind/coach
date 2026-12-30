import { recordedSleepHours } from '../server/utils/wellness-edits'
import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import { HEALTH_SAFETY_RULES } from '../server/utils/coach-safety'
import './init'
import { createHash } from 'node:crypto'
import { logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis, buildWorkoutSummary } from '../server/utils/gemini'
import { correctWorkoutLoads } from '../server/utils/training-stress'
import { describeGoalRaces, goalRaces } from '../server/utils/event-schedule'
import { describeGoalTarget } from '../server/utils/goal-target'
import {
  WORKOUT_STRUCTURE_AI_MAX_RETRIES,
  WORKOUT_STRUCTURE_AI_TIMEOUT_MS
} from '../server/utils/workout-ai-timeouts'
import { prisma } from '../server/utils/db'
import { formatPromptDistanceUnitRule } from '../server/utils/ai-prompt-format'
import { pickStartTimeForDay } from '../server/utils/start-time-slots'
import {
  describeInterruptions,
  isIllOrInjured,
  loadInterruptions
} from '../server/utils/plans/interruptions'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { sportSettingsRepository } from '../server/utils/repositories/sportSettingsRepository'
import {
  getUserTimezone,
  getStartOfDaysAgoUTC,
  formatUserDate,
  daysUntilStoredDay
} from '../server/utils/date'
import { filterGoalsForContext } from '../server/utils/goal-context'
import { sortGoalsByPriority } from '../server/utils/goal-priority'
import { enqueuePlannedWorkoutStructureGeneration } from '../server/utils/planned-workout-structure-trigger'
import { autoUploadPlannedWorkoutToIntervalsIfEnabled } from '../server/utils/intervals-sync'
import { registerTaskHandler } from '../server/utils/task-registry'
import { refreshStoredFuelingPlans } from '../server/utils/nutrition/refresh-stored-fueling'
import { isQuotaExceededError } from '../server/utils/quotas/engine'
import { normalizeGeneratedWorkoutType } from '../server/utils/plans/workout-type'
import { findShownFtp, usesGeneralFtp } from '../server/utils/workout-ftp'
import { withIndoorFtp } from '../shared/indoor-ftp'
import { generatedWorkoutLabels } from '../server/utils/generated-workout-labels'
import { formatSportZones } from '../server/utils/sport-zones-prompt'

const adHocWorkoutSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    type: { type: 'string' },
    durationMinutes: { type: 'integer' },
    targetTss: { type: 'integer' },
    intensity: {
      type: 'string',
      enum: ['Recovery', 'Endurance', 'Tempo', 'Threshold', 'VO2Max', 'Anaerobic']
    },
    objective: {
      type: 'string',
      description: 'Primary physiological objective for this session.'
    },
    executionCues: {
      type: 'array',
      items: { type: 'string' },
      description: '3 concise cues for how to execute the session well.'
    },
    reasoningText: { type: 'string' }
  },
  required: [
    'title',
    'type',
    'durationMinutes',
    'targetTss',
    'intensity',
    'objective',
    'reasoningText'
  ]
}

/** The sports that the dashboard offers. */
const AD_HOC_TYPES = ['Ride', 'Run', 'Swim', 'WeightTraining']

interface AdHocWorkoutSuggestion {
  title: string
  description: string
  type: string
  durationMinutes: number
  targetTss: number
  intensity: 'Recovery' | 'Endurance' | 'Tempo' | 'Threshold' | 'VO2Max' | 'Anaerobic'
  objective: string
  executionCues: string[]
  reasoningText: string
}

type GenerateAdHocWorkoutPayload = { userId: string; date: Date | string; preferences?: any }

/**
 * A primary key that every attempt of one run agrees on. The uploader replaces `externalId`, so only
 * the id can tell that an earlier attempt already saved the workout. The requested date is included
 * because a queue that was reset can hand out the same run id again.
 */
function workoutIdForRun({ userId, date }: GenerateAdHocWorkoutPayload, runId: string) {
  const hex = createHash('sha256')
    .update(JSON.stringify(['ad-hoc', userId, date, runId]))
    .digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export async function runGenerateAdHocWorkout(
  payload: GenerateAdHocWorkoutPayload,
  execution?: { runId?: string }
) {
  const { userId, date, preferences } = payload

  const workoutId = execution?.runId ? workoutIdForRun(payload, execution.runId) : undefined
  const findSaved = async () =>
    workoutId ? prisma.plannedWorkout.findUnique({ where: { id: workoutId } }) : null
  // A retry: the workout is saved, and its upload may have reached the provider already.
  if (await findSaved()) return finishStructureGeneration(userId, workoutId!)

  const timezone = await getUserTimezone(userId)
  // Calculate today based on user's timezone date string forced to UTC midnight
  // This ensures it matches @db.Date columns (e.g. 2026-01-09T00:00:00Z) even if the real start of day is previous UTC day
  const dateObj = new Date(date)
  const dateStr = formatUserDate(dateObj, timezone, 'yyyy-MM-dd')
  const localTime = formatUserDate(dateObj, timezone, 'HH:mm')
  const today = new Date(`${dateStr}T00:00:00Z`)

  // The athlete asks for today, and only Intervals.icu can change a note that is out of date. So
  // illness and injury make the workout easier, but refuse none.
  const interruptions = await loadInterruptions(prisma, userId, today, today)
  const unwellRule = isIllOrInjured(dateStr, interruptions)
    ? `
    - The calendar marks the athlete as sick or injured today. They ask for a workout all the same, so the note may be out of date. Unless their instructions say that they are well again, keep it short and easy whatever intensity they chose, put no load on an injured part, and tell them in the description to rest instead if they still have symptoms.`
    : ''

  logger.log('Generating ad-hoc workout', {
    userId,
    date: today,
    type: preferences?.type,
    durationMinutes: preferences?.durationMinutes,
    notesChars: preferences?.notes?.length ?? 0,
    timezone,
    localTime
  })

  const requestedType = preferences?.type
    ? normalizeGeneratedWorkoutType(preferences.type)
    : undefined
  const allowedTypes = requestedType ? [requestedType] : AD_HOC_TYPES
  // Without a request the athlete's settings for cycling are shown, and named as such.
  const settingsType = requestedType || 'Ride'

  // Fetch Data
  const [todayMetric, recentWorkouts, user, athleteProfile, rawActiveGoals, sportSettings] =
    await Promise.all([
      wellnessRepository.getByDate(userId, today),
      workoutRepository.getForUser(userId, {
        startDate: getStartOfDaysAgoUTC(timezone, 7),
        limit: 10,
        orderBy: { date: 'desc' },
        includeDuplicates: false
      }),
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          name: true,
          nickname: true,
          ftp: true,
          weight: true,
          maxHr: true,
          aiPersona: true,
          aiContext: true,
          distanceUnits: true,
          temperatureUnits: true,
          language: true,
          defaultWorkoutStartTime: true
        }
      }),
      prisma.report.findFirst({
        where: { userId, type: 'ATHLETE_PROFILE', status: 'COMPLETED' },
        orderBy: { createdAt: 'desc' },
        select: { analysisJson: true }
      }),
      prisma.goal.findMany({
        where: {
          userId,
          status: 'ACTIVE'
        },
        orderBy: { createdAt: 'asc' },
        select: {
          title: true,
          type: true,
          description: true,
          metric: true,
          targetValue: true,
          targetDate: true,
          eventDate: true,
          priority: true,
          events: goalRaces(userId)
        }
      }),
      sportSettingsRepository.getForActivityType(userId, settingsType)
    ])
  const activeGoals = filterGoalsForContext(sortGoalsByPriority(rawActiveGoals), timezone, today)

  const settings = withIndoorFtp(sportSettings, settingsType, user?.ftp)

  // Build Context
  const ftp = await findShownFtp(
    userId,
    { date: today, type: settingsType },
    settings?.ftp || user?.ftp
  )
  let ftpContext = 'FTP unknown (describe intensity as percent of threshold or RPE, never in watts)'
  if (ftp) {
    ftpContext = `FTP ${ftp}W`
  } else if (!usesGeneralFtp(settingsType)) {
    ftpContext = `no threshold power for ${settingsType} (describe intensity by heart rate, pace or RPE, never in watts)`
  }
  let context = `Athlete: ${ftpContext}. Persona: ${user?.aiPersona || 'Supportive'}.\n${formatAthleteIdentity(user)}`
  if (user?.aiContext) {
    context += `\nUSER PROVIDED CONTEXT / ABOUT ME / SPECIAL INSTRUCTIONS:\n${user.aiContext}`
  }
  if (todayMetric) {
    const sleepHours = recordedSleepHours(todayMetric)
    const recovery = todayMetric.recoveryScore
    context += `\nRecovery: ${recovery != null ? `${recovery}%` : 'Unknown'}. Sleep: ${sleepHours != null ? `${Math.round(sleepHours * 10) / 10}h` : 'Unknown'}.`
  }
  if (interruptions.length > 0) {
    context += `\nCalendar notes for today:\n${describeInterruptions(interruptions)}`
  }
  context += `\nRecent Workouts: ${recentWorkouts.length > 0 ? buildWorkoutSummary(await correctWorkoutLoads(userId, recentWorkouts), timezone, user?.distanceUnits, user?.temperatureUnits) : 'None'}.`

  if (sportSettings) {
    const scope = requestedType
      ? `for ${requestedType}`
      : 'and FTP for cycling, never to be used for another sport'
    context += `\n\nDEFINED ZONES ${scope} (Use these for intensity):\n`
    context += formatSportZones(settings!, {
      type: settingsType,
      ftp,
      distanceUnits: user?.distanceUnits
    })
  }

  if (athleteProfile?.analysisJson) {
    const p = athleteProfile.analysisJson as any
    context += `\nFocus: ${p.planning_context?.current_focus || 'General Fitness'}.`
  }

  if (activeGoals.length > 0) {
    context += `\n\nCURRENT GOALS:\n${activeGoals
      .map((g) => {
        const daysToTarget = g.targetDate
          ? daysUntilStoredDay(new Date(g.targetDate), timezone)
          : null
        let goalLine = `- ${g.title} (${g.type})`
        if (daysToTarget !== null) goalLine += ` (${daysToTarget} days left)`
        const goalTarget = describeGoalTarget(g)
        if (goalTarget) goalLine += ` | ${goalTarget}`
        goalLine += describeGoalRaces(g, ' | ', timezone)
        return goalLine
      })
      .join('\n')}`
  }

  // Incorporate User Preferences
  let goalPrompt = 'Based on recovery and recent history, create the optimal workout.'
  if (preferences) {
    goalPrompt = `The user has requested a specific workout:
      - Type: ${requestedType || 'Any'}
      - Duration: ${preferences.durationMinutes || 'Auto'} minutes
      - Intensity: ${preferences.intensity || 'Auto'}
      - Instructions: "${preferences.notes || 'None'}"
      
      Create a workout matching these constraints while optimizing for the athlete's context.`
  } else {
    goalPrompt += `
      - If recovery is low (<33%), prescribe Active Recovery or Rest (but since the user ASKED for a workout, give a very easy Recovery spin/jog).
      - If recovery is good, prescribe a workout that fits the current focus or maintains fitness.`
  }

  const prompt = `Design one high-quality workout prescription for this athlete for TODAY.
    
    LOCAL CONTEXT:
    - Date: ${dateStr}
    - Time: ${localTime}
    - Timezone: ${timezone}

    CONTEXT:
    ${context}
    
    GOAL:
    ${goalPrompt}
    
    ${HEALTH_SAFETY_RULES}
    COACHING RULES:
    - The workout must have one clear physiological objective (recovery, aerobic endurance, tempo, threshold, VO2, neuromuscular).
    - Match stimulus to readiness: lower risk and lower dose when recovery is poor.
    - Avoid prescribing maximal work if current recovery markers are low.${unwellRule}
    - Keep the session realistic and executable in the requested time.
    - Prefer minimum effective dose over excessive load when uncertainty exists.
    - Use the athlete's defined zones/thresholds when setting intensity language.
    - Provide concise athlete-facing execution cues.
    - ${formatPromptDistanceUnitRule(user?.distanceUnits)}
    - Write every text the athlete reads in ${user?.language || 'English'}. Keep type and intensity as the listed values.
    
    OUTPUT:
    JSON with title, description, type (${allowedTypes.join('/')}), durationMinutes, targetTss, intensity, objective, executionCues, and reasoning.`

  const schema = {
    ...adHocWorkoutSchema,
    properties: {
      ...adHocWorkoutSchema.properties,
      type: { type: 'string', enum: allowedTypes }
    }
  }
  const generate = () =>
    generateStructuredAnalysis<AdHocWorkoutSuggestion>(prompt, schema, 'flash', {
      userId,
      operation: 'generate_ad_hoc_workout',
      entityType: 'PlannedWorkout',
      timeoutMs: WORKOUT_STRUCTURE_AI_TIMEOUT_MS,
      maxRetries: WORKOUT_STRUCTURE_AI_MAX_RETRIES
    })
  const isAllowed = (answer: AdHocWorkoutSuggestion) =>
    allowedTypes.includes(normalizeGeneratedWorkoutType(answer.type))

  // A workout for another sport is written for that sport, so it cannot just be renamed.
  let suggestion = await generate()
  if (!isAllowed(suggestion)) suggestion = await generate()
  if (!isAllowed(suggestion)) {
    throw new Error(`The AI did not return a ${allowedTypes.join(' or ')} workout`)
  }
  const type = normalizeGeneratedWorkoutType(suggestion.type)

  const labels = generatedWorkoutLabels(user?.language)

  // The run can wait in the queue or be repeated, but its day stays the one of the request.
  const savedAt = new Date()
  const isSameDay = formatUserDate(savedAt, timezone, 'yyyy-MM-dd') === dateStr

  // Create Planned Workout
  const workoutData = {
    id: workoutId,
    userId,
    date: today, // Correctly aligned to user's local day start (UTC)
    startTime: await pickStartTimeForDay({
      userId,
      date: today,
      type,
      durationSec: suggestion.durationMinutes * 60,
      defaultStartTime: user?.defaultWorkoutStartTime,
      now: isSameDay ? savedAt : dateObj
    }),
    title: suggestion.title,
    description: `${suggestion.description}\n\n${labels.objective}: ${suggestion.objective}\n${
      Array.isArray(suggestion.executionCues) && suggestion.executionCues.length > 0
        ? `${labels.cues}: ${suggestion.executionCues.join(' | ')}\n`
        : ''
    }\n${labels.reasoning}: ${suggestion.reasoningText}`,
    type,
    durationSec: suggestion.durationMinutes * 60,
    tss: suggestion.targetTss,
    syncStatus: 'LOCAL_ONLY', // Mark as local initially
    externalId: `adhoc-${userId}-${Date.now()}`, // Generate unique external ID
    managedBy: 'COACH_WATTS'
  }
  let plannedWorkout
  try {
    plannedWorkout = await prisma.plannedWorkout.create({ data: workoutData })
  } catch (error) {
    // Another attempt of this run, or a create whose reply got lost, has saved it.
    if (!(await findSaved())) throw error
    return finishStructureGeneration(userId, workoutId!)
  }

  logger.log('Created planned workout', { id: plannedWorkout.id })
  await refreshStoredFuelingPlans(userId, [plannedWorkout.date], 'GenerateAdHocWorkout')

  try {
    await autoUploadPlannedWorkoutToIntervalsIfEnabled({
      id: plannedWorkout.id,
      userId,
      externalId: plannedWorkout.externalId,
      date: plannedWorkout.date,
      startTime: plannedWorkout.startTime,
      title: plannedWorkout.title,
      description: plannedWorkout.description,
      type: plannedWorkout.type,
      durationSec: plannedWorkout.durationSec,
      tss: plannedWorkout.tss,
      managedBy: plannedWorkout.managedBy
    })
  } catch (error) {
    // The workout is saved, and the provider may have accepted it: do not fail into another upload.
    logger.warn('Ad-hoc workout upload outcome unknown', {
      plannedWorkoutId: plannedWorkout.id,
      error
    })
  }

  return finishStructureGeneration(userId, plannedWorkout.id)
}

async function finishStructureGeneration(userId: string, plannedWorkoutId: string) {
  // A retry must not replace a run that was already dispatched, which would use another quota unit.
  const dispatched = await prisma.workoutStructureGenerationRun.findFirst({
    where: { plannedWorkoutId, userId, triggerRunId: { not: null } },
    select: { triggerRunId: true }
  })
  if (dispatched) {
    return {
      success: true,
      plannedWorkoutId,
      structure_generation: 'queued',
      run_id: dispatched.triggerRunId
    }
  }

  // Trigger Structure Generation. The revision prevents any older job from
  // replacing this newly requested structure.
  const queued = await enqueuePlannedWorkoutStructureGeneration({
    userId,
    plannedWorkoutId,
    source: 'ad-hoc',
    // Reserves the unit now, so that concurrent requests cannot share the last one.
    quotaCheckedAtEnqueue: true
  }).catch((error: unknown) => {
    // The workout exists already, and a retry cannot add allowance.
    if (!isQuotaExceededError(error)) throw error
    return { status: 'failed' as const, error: (error as Error).message }
  })

  if (queued.status === 'failed') {
    return {
      success: true,
      plannedWorkoutId,
      structure_generation: 'failed',
      structure_error: queued.error
    }
  }

  return {
    success: true,
    plannedWorkoutId,
    structure_generation: 'queued',
    run_id: queued.runId
  }
}

registerTaskHandler('generate-ad-hoc-workout', runGenerateAdHocWorkout)

export const generateAdHocWorkoutTask = task({
  id: 'generate-ad-hoc-workout',
  maxDuration: 300,
  run: (payload: GenerateAdHocWorkoutPayload, { ctx }) =>
    runGenerateAdHocWorkout(payload, { runId: ctx.run.id })
})
