import { SESSION_SAFETY_RULES } from '../server/utils/coach-safety'
import { getPreferredAthleteName } from '../server/utils/athlete-identity'
import './init'
import { checkQuota } from '../server/utils/quotas/engine'
import { hasRetriedRunUsage } from '../server/utils/quotas/run-usage'
import { logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import {
  WORKOUT_STRUCTURE_AI_MAX_RETRIES,
  WORKOUT_STRUCTURE_AI_TIMEOUT_MS
} from '../server/utils/workout-ai-timeouts'
import { prisma } from '../server/utils/db'
import { userReportsQueue } from './queues'
import { publishActivityEvent } from '../server/utils/activity-realtime'
import { writeCanonicalPlannedWorkoutStructure } from '../server/utils/canonical-planned-workout-write'
import { requeuePendingPublication } from '../server/utils/planned-workout-manual-structure-edit'
import { isPlannedWorkoutSyncEnabled } from '../server/utils/planned-workout-service'
import { sportSettingsRepository } from '../server/utils/repositories/sportSettingsRepository'
import { withIndoorFtp } from '../shared/indoor-ftp'
import { computeStructuredWorkoutDurationSec } from '../server/utils/structured-workout-persistence'
import { resolveWorkoutTargeting } from './utils/workout-targeting'

const messageGenerationSchema = {
  type: 'object',
  properties: {
    messages: {
      type: 'array',
      description: 'List of timed messages to be displayed during the workout',
      items: {
        type: 'object',
        properties: {
          timestamp: {
            type: 'integer',
            description: 'Time in seconds from start when message appears'
          },
          text: { type: 'string', description: 'The message content' },
          duration: { type: 'integer', description: 'How long to show the message (default 10s)' }
        },
        required: ['timestamp', 'text']
      }
    }
  },
  required: ['messages']
}

/** The messages that can be shown: with a text, at a time within the workout. */
function usableMessages(messages: unknown, workoutSec: number) {
  if (!Array.isArray(messages)) return []
  return messages.filter(
    (message) =>
      typeof message?.text === 'string' &&
      message.text.trim() !== '' &&
      message.timestamp >= 0 &&
      (!workoutSec || message.timestamp <= workoutSec)
  )
}

export const generateWorkoutMessagesTask = task({
  id: 'generate-workout-messages',
  queue: userReportsQueue,
  maxDuration: 300,
  run: async (
    payload: { plannedWorkoutId: string; tone: string; context?: string; requestedAt?: string },
    context?: any
  ) => {
    const { plannedWorkoutId, tone, context: athleteContext } = payload

    const workout = await prisma.plannedWorkout.findUnique({
      where: { id: plannedWorkoutId },
      include: {
        user: { select: { name: true, nickname: true, aiPersona: true } }
      }
    })

    if (!workout || !workout.structuredWorkout) throw new Error('Workout or structure not found')

    // A run takes one unit, also when it is retried after the model has answered.
    const isQuotaCounted = await hasRetriedRunUsage({
      userId: workout.userId,
      entityId: plannedWorkoutId,
      operation: 'generate_workout_messages',
      requestedAt: payload.requestedAt,
      attempt: context
    })
    try {
      if (!isQuotaCounted) await checkQuota(workout.userId, 'generate_workout_messages')
    } catch (quotaError: any) {
      if (quotaError.statusCode === 429) {
        logger.warn('Quota exceeded for generate_workout_messages', { userId: workout.userId })
        return { success: false, reason: 'QUOTA_EXCEEDED' }
      }
      throw quotaError
    }

    const structure = workout.structuredWorkout as any

    const prompt = `Add engaging coaching messages to this ${workout.type || 'activity'} workout.
    
    WORKOUT:
    - Title: ${workout.title}
    - Type: ${workout.type || 'Unknown'}
    - Description: ${workout.description}
    - Structure: ${JSON.stringify(structure.steps)}
    
    PARAMETERS:
    - Tone: ${tone || workout.user.aiPersona || 'Motivational'}
    - Athlete Name: ${getPreferredAthleteName(workout.user)}
    - Additional Context: ${athleteContext || 'Focus on form and consistency.'}
    
    INSTRUCTIONS:
    - Generate a list of timed text messages to display during the workout.
    - Messages should start at specific seconds (timestamp).
    - Include:
      1. Warmup encouragement.
      2. "Heads up" before hard intervals (e.g. "1 min to go! Get ready to push!").
      3. Technical cues during intervals (e.g. "Smooth circles", "Relax shoulders").
      4. Celebration after hard efforts.
      5. Educational tidbits about WHY we are doing this zone/effort.
      6. Fun/Engaging banter to keep them motivated.
    - Ensure messages align with the workout intensity (don't joke during a VO2 max interval, encourage instead).
    ${SESSION_SAFETY_RULES}
    OUTPUT JSON format matching the schema.`

    const result = await generateStructuredAnalysis<{ messages: any[] }>(
      prompt,
      messageGenerationSchema,
      'flash',
      {
        userId: workout.userId,
        operation: 'generate_workout_messages',
        entityType: 'PlannedWorkout',
        entityId: plannedWorkoutId,
        counted: !isQuotaCounted,
        timeoutMs: WORKOUT_STRUCTURE_AI_TIMEOUT_MS,
        maxRetries: WORKOUT_STRUCTURE_AI_MAX_RETRIES
      }
    )

    const messages = usableMessages(
      result.messages,
      Math.max(
        workout.durationSec || 0,
        computeStructuredWorkoutDurationSec(structure, workout.type || undefined)
      )
    )
    if (messages.length === 0) throw new Error('The AI returned no usable workout messages')

    // Merge messages into existing structure
    const updatedStructure = { ...structure, messages }

    const sportSettings = withIndoorFtp(
      await sportSettingsRepository.getForActivityType(workout.userId, workout.type || ''),
      workout.type
    )
    const { targetPolicy } = resolveWorkoutTargeting(sportSettings)
    const write = await writeCanonicalPlannedWorkoutStructure({
      plannedWorkoutId,
      expectedStructureRevision: workout.structureRevision,
      source: 'MANUAL_EDIT',
      structure: updatedStructure,
      zoneProfileSnapshot: structure.zoneProfileSnapshot,
      allowDiagnostics: true,
      // The athlete may have changed the numbers of the session while the model was working.
      messagesOnly: true,
      refs: {
        ftp: Number(sportSettings?.ftp || 0),
        lthr: Number(sportSettings?.lthr || 0),
        maxHr: Number(sportSettings?.maxHr || 0),
        thresholdPace: Number(sportSettings?.thresholdPace || 0)
      },
      fallbackOrder: targetPolicy.fallbackOrder as Array<'power' | 'heartRate' | 'pace' | 'rpe'>
    })
    // A new attempt writes messages for the changed steps.
    if (write.stale) throw new Error('The workout changed while its messages were generated')

    // The queue drops a publication of an older revision, such as a move that still waits there.
    if (
      write.workout &&
      !['LOCAL_ONLY', 'SYNCED'].includes(write.previousSyncStatus ?? '') &&
      (await isPlannedWorkoutSyncEnabled(workout.userId))
    ) {
      await requeuePendingPublication(workout.userId, plannedWorkoutId, write.workout)
    }

    const updatedWorkout = await prisma.plannedWorkout.findUnique({
      where: { id: plannedWorkoutId }
    })
    if (!updatedWorkout) throw new Error('Workout not found after message update')

    await publishActivityEvent(updatedWorkout.userId, {
      scope: 'calendar',
      entityType: 'planned_workout',
      entityId: updatedWorkout.id,
      reason: 'updated'
    })

    return { success: true, count: messages.length }
  }
})
