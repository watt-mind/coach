import { formatAthleteIdentity } from '../server/utils/athlete-identity'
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

const adHocWorkoutSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    type: { type: 'string', enum: ['Ride', 'Run'] }, // Simplified for now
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

interface AdHocWorkoutSuggestion {
  title: string
  description: string
  type: 'Ride' | 'Run'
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

  logger.log('Generating ad-hoc workout', {
    userId,
    date: today,
    type: preferences?.type,
    durationMinutes: preferences?.durationMinutes,
    notesChars: preferences?.notes?.length ?? 0,
    timezone,
    localTime
  })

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
          distanceUnits: true,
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
      // Fetch settings for requested type or default to Ride
      sportSettingsRepository.getForActivityType(userId, preferences?.type || 'Ride')
    ])
  const activeGoals = filterGoalsForContext(sortGoalsByPriority(rawActiveGoals), timezone, today)

  // Build Context
  const ftp = sportSettings?.ftp || user?.ftp
  const ftpContext = ftp
    ? `FTP ${ftp}W`
    : 'FTP unknown (describe intensity as percent of threshold or RPE, never in watts)'
  let context = `Athlete: ${ftpContext}. Persona: ${user?.aiPersona || 'Supportive'}.\n${formatAthleteIdentity(user)}`
  if (todayMetric) {
    context += `\nRecovery: ${todayMetric.recoveryScore || 'Unknown'}%. Sleep: ${todayMetric.sleepHours || 0}h.`
  }
  context += `\nRecent Workouts: ${recentWorkouts.length > 0 ? buildWorkoutSummary(await correctWorkoutLoads(userId, recentWorkouts), timezone, user?.distanceUnits) : 'None'}.`

  if (sportSettings) {
    context += `\n\nDEFINED ZONES (Use these for intensity):`
    if (sportSettings.hrZones && Array.isArray(sportSettings.hrZones)) {
      context += '\nHeart Rate:\n'
      sportSettings.hrZones.forEach((z: any) => {
        context += `- ${z.name}: ${z.min}-${z.max} bpm\n`
      })
    }
    if (ftp && sportSettings.powerZones && Array.isArray(sportSettings.powerZones)) {
      context += '\nPower:\n'
      sportSettings.powerZones.forEach((z: any) => {
        context += `- ${z.name}: ${z.min}-${z.max} W\n`
      })
    }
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
      - Type: ${preferences.type || 'Any'}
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
    
    COACHING RULES:
    - The workout must have one clear physiological objective (recovery, aerobic endurance, tempo, threshold, VO2, neuromuscular).
    - Match stimulus to readiness: lower risk and lower dose when recovery is poor.
    - Avoid prescribing maximal work if current recovery markers are low.
    - Keep the session realistic and executable in the requested time.
    - Prefer minimum effective dose over excessive load when uncertainty exists.
    - Use the athlete's defined zones/thresholds when setting intensity language.
    - Provide concise athlete-facing execution cues.
    - ${formatPromptDistanceUnitRule(user?.distanceUnits)}
    
    OUTPUT:
    JSON with title, description, type (Ride/Run), durationMinutes, targetTss, intensity, objective, executionCues, and reasoning.`

  const suggestion = await generateStructuredAnalysis<AdHocWorkoutSuggestion>(
    prompt,
    adHocWorkoutSchema,
    'flash',
    {
      userId,
      operation: 'generate_ad_hoc_workout',
      entityType: 'PlannedWorkout',
      timeoutMs: WORKOUT_STRUCTURE_AI_TIMEOUT_MS,
      maxRetries: WORKOUT_STRUCTURE_AI_MAX_RETRIES
    }
  )

  // Create Planned Workout
  const workoutData = {
    id: workoutId,
    userId,
    date: today, // Correctly aligned to user's local day start (UTC)
    startTime: await pickStartTimeForDay({
      userId,
      date: today,
      type: suggestion.type,
      durationSec: suggestion.durationMinutes * 60,
      defaultStartTime: user?.defaultWorkoutStartTime
    }),
    title: suggestion.title,
    description: `${suggestion.description}\n\nObjective: ${suggestion.objective}\n${
      Array.isArray(suggestion.executionCues) && suggestion.executionCues.length > 0
        ? `Execution Cues: ${suggestion.executionCues.join(' | ')}\n`
        : ''
    }\nReasoning: ${suggestion.reasoningText}`,
    type: suggestion.type,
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
