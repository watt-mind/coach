import { THRESHOLD_LABELS } from './email-body-i18n'
import { prisma } from './db'
import { queueEmail } from './email-service'
import { isWorkoutEligibleForAutomaticInsights } from './automatic-workout-insights'
import { allowsAutomaticAi } from './ai-consent'
import { formatPromptPace } from './ai-prompt-format'
import { dispatchTask } from './task-dispatcher'
import { buildUserRunTags } from './trigger-run-tags'
import {
  EMAIL_ATHLETE_SELECT,
  EMAIL_WORKOUT_SELECT,
  loadWorkoutEmailInput,
  type EmailAthlete,
  type EmailWorkout
} from './workout-email-data'
import { buildWorkoutEmailReport } from './workout-email-report'
import { isRecentForNotices, WORKOUT_NOTICE_LOOKBACK_MS } from './workout-notice-age'

/** How long the recording and everything that follows from it usually take to arrive. */
const WORKOUT_RECEIVED_DELAY = '5m'
const WORKOUT_RECEIVED_MIN_DURATION_SEC = 10 * 60
const WORKOUT_RECEIVED_COOLDOWN_MINUTES = 15
const WORKOUT_RECEIVED_ACTIVE_STATUSES = [
  'QUEUED',
  'SENDING',
  'SENT',
  'DELIVERED',
  'OPENED',
  'CLICKED'
] as const
const verboseWorkoutInsightEmailLogs = process.env.CW_VERBOSE_WORKOUT_EMAIL_LOGS === '1'

type TriggerType = 'on-workout-received' | 'on-analysis-ready'

type QueueWorkoutInsightEmailOptions = {
  workoutId: string
  triggerType: TriggerType
}

function logWorkoutInsightSkip(context: Record<string, unknown>) {
  if (verboseWorkoutInsightEmailLogs) {
    console.info('[WorkoutInsightEmail] Skipped', context)
  }
}

function roundDateDownToFiveMinutes(date: Date) {
  const bucketMs = 5 * 60 * 1000
  return new Date(Math.floor(date.getTime() / bucketMs) * bucketMs)
}

function roundDistanceKmToTenth(distanceKm?: number) {
  if (typeof distanceKm !== 'number' || distanceKm <= 0) return null
  return Math.round(distanceKm * 10) / 10
}

export function buildWorkoutReceivedActivityFingerprint(input: {
  userId: string
  workoutType?: string | null
  workoutDate: Date
  durationSec: number
  distanceKm?: number
}) {
  const normalizedWorkoutType = (input.workoutType || 'unknown').trim().toLowerCase()
  const roundedStart = roundDateDownToFiveMinutes(input.workoutDate).toISOString()
  const roundedDurationMinutes = Math.max(1, Math.round(input.durationSec / 60))
  const roundedDistance = roundDistanceKmToTenth(input.distanceKm)

  return [
    input.userId,
    normalizedWorkoutType,
    roundedStart,
    `dur:${roundedDurationMinutes}`,
    `dist:${roundedDistance === null ? 'na' : roundedDistance}`
  ].join('|')
}

/** From the start, unlike a notification, so that an athlete gets no more emails than before. */
function getOldestEmailedWorkoutDate(now = new Date()) {
  return new Date(now.getTime() - WORKOUT_NOTICE_LOOKBACK_MS)
}

export function evaluateWorkoutReceivedEligibility(input: {
  durationSec: number
  workoutDate: Date
  now?: Date
}) {
  if (input.durationSec < WORKOUT_RECEIVED_MIN_DURATION_SEC) {
    return { eligible: false as const, reason: 'duration_below_10_minutes' as const }
  }

  if (input.workoutDate < getOldestEmailedWorkoutDate(input.now)) {
    return { eligible: false as const, reason: 'workout_older_than_24_hours' as const }
  }

  return { eligible: true as const }
}

/** What both emails about a workout show. It is calculated from the numbers, no AI writes any of it. */
export async function buildWorkoutEmailProps(workout: EmailWorkout, user: EmailAthlete) {
  const baseUrl = process.env.NUXT_PUBLIC_SITE_URL || 'https://coachwatts.com'
  return {
    name: user.name || 'Athlete',
    workoutId: workout.id,
    workoutTitle: workout.title || 'Workout',
    workoutType: workout.type || undefined,
    workoutAt: workout.date.toISOString(),
    report: buildWorkoutEmailReport(await loadWorkoutEmailInput(workout, user)),
    workoutUrl: `${baseUrl}/workouts/${workout.id}`,
    chatUrl: `${baseUrl}/chat?workoutId=${workout.id}`
  }
}

/**
 * Plans the email about a new activity. It waits until the recording, the link to the plan and the
 * loads are stored, and until copies of the same activity from other apps are merged.
 */
export async function scheduleWorkoutReceivedEmail(workout: {
  id: string
  userId: string
  date: Date
  durationSec: number
}) {
  if (process.env.CW_DISABLE_EMAILS === '1') return
  const { eligible } = evaluateWorkoutReceivedEligibility({
    durationSec: workout.durationSec,
    workoutDate: workout.date
  })
  if (!eligible) return
  await dispatchTask(
    'queue-workout-email',
    { workoutId: workout.id },
    { delay: WORKOUT_RECEIVED_DELAY, tags: buildUserRunTags(workout.userId) }
  )
}

export async function queueWorkoutInsightEmail(options: QueueWorkoutInsightEmailOptions) {
  const { workoutId, triggerType } = options
  const logContext = { workoutId, triggerType }

  if (process.env.CW_DISABLE_EMAILS === '1') {
    logWorkoutInsightSkip({
      ...logContext,
      reason: 'emails_disabled_by_environment'
    })
    return { queued: false, reason: 'emails_disabled_by_environment' }
  }

  const workout = await prisma.workout.findUnique({
    where: { id: workoutId },
    select: EMAIL_WORKOUT_SELECT
  })

  if (!workout) {
    logWorkoutInsightSkip({ ...logContext, reason: 'workout_not_found' })
    return { queued: false, reason: 'workout_not_found' }
  }

  if (workout.isDuplicate) {
    logWorkoutInsightSkip({
      ...logContext,
      userId: workout.userId,
      reason: 'duplicate_workout'
    })
    return { queued: false, reason: 'duplicate_workout' }
  }

  const [user, pref] = await Promise.all([
    prisma.user.findUnique({
      where: { id: workout.userId },
      select: {
        ...EMAIL_ATHLETE_SELECT,
        aiAutoAnalyzeWorkouts: true,
        aiConsentGranted: true,
        deactivatedAt: true
      }
    }),
    prisma.emailPreference.findUnique({
      where: {
        userId_channel: {
          userId: workout.userId,
          channel: 'EMAIL'
        }
      }
    })
  ])

  if (!user) {
    logWorkoutInsightSkip({
      ...logContext,
      userId: workout.userId,
      reason: 'user_not_found'
    })
    return { queued: false, reason: 'user_not_found' }
  }

  if (user.deactivatedAt) {
    logWorkoutInsightSkip({
      ...logContext,
      userId: workout.userId,
      reason: 'user_deactivated'
    })
    return { queued: false, reason: 'user_deactivated' }
  }

  // Without stored preferences nobody has seen this email's setting, so it stays off until then
  const neverSetPreferences = !pref && triggerType !== 'on-workout-received'

  if (neverSetPreferences || pref?.globalUnsubscribe || pref?.workoutAnalysis === false) {
    logWorkoutInsightSkip({
      ...logContext,
      userId: workout.userId,
      hasPreferenceRow: Boolean(pref),
      globalUnsubscribe: Boolean(pref?.globalUnsubscribe),
      workoutAnalysisEnabled: pref?.workoutAnalysis ?? null,
      reason: 'email_preference_disabled'
    })
    return { queued: false, reason: 'email_preference_disabled' }
  }

  if (!isWorkoutEligibleForAutomaticInsights(workout.type)) {
    logWorkoutInsightSkip({
      ...logContext,
      userId: workout.userId,
      workoutType: workout.type,
      reason: 'unsupported_workout_type'
    })
    return { queued: false, reason: 'unsupported_workout_type' }
  }

  const distanceKm =
    workout.distanceMeters && workout.distanceMeters > 0
      ? Math.round((workout.distanceMeters / 1000) * 10) / 10
      : undefined
  const workoutReceivedFingerprint = buildWorkoutReceivedActivityFingerprint({
    userId: workout.userId,
    workoutType: workout.type,
    workoutDate: workout.date,
    durationSec: workout.durationSec,
    distanceKm
  })
  const workoutReceivedIdempotencyKey = `workout-received:${workoutReceivedFingerprint}`
  const workoutAnalysisIdempotencyKey = `workout-analysis:${workout.id}`

  if (triggerType === 'on-workout-received') {
    if (user.aiAutoAnalyzeWorkouts && allowsAutomaticAi(user)) {
      logWorkoutInsightSkip({
        ...logContext,
        userId: workout.userId,
        aiAutoAnalyzeWorkouts: user.aiAutoAnalyzeWorkouts,
        reason: 'auto_ai_enabled_wait_for_enhanced_email'
      })
      return { queued: false, reason: 'auto_ai_enabled_wait_for_enhanced_email' }
    }

    const eligibility = evaluateWorkoutReceivedEligibility({
      durationSec: workout.durationSec,
      workoutDate: workout.date
    })
    if (!eligibility.eligible) {
      logWorkoutInsightSkip({
        ...logContext,
        userId: workout.userId,
        durationSec: workout.durationSec,
        workoutDate: workout.date.toISOString(),
        reason: eligibility.reason
      })
      return { queued: false, reason: eligibility.reason }
    }

    const cooldownWindowStart = new Date(Date.now() - WORKOUT_RECEIVED_COOLDOWN_MINUTES * 60 * 1000)
    const recentWorkoutReceived = await prisma.emailDelivery.findFirst({
      where: {
        userId: workout.userId,
        templateKey: 'WorkoutReceived',
        createdAt: { gte: cooldownWindowStart },
        status: { in: [...WORKOUT_RECEIVED_ACTIVE_STATUSES] }
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true }
    })
    if (recentWorkoutReceived) {
      logWorkoutInsightSkip({
        ...logContext,
        userId: workout.userId,
        reason: 'workout_received_cooldown_active',
        cooldownMinutes: WORKOUT_RECEIVED_COOLDOWN_MINUTES,
        recentDeliveryId: recentWorkoutReceived.id,
        recentCreatedAt: recentWorkoutReceived.createdAt.toISOString()
      })
      return { queued: false, reason: 'workout_received_cooldown_active' }
    }

    const duplicateActivityDelivery = await prisma.emailDelivery.findUnique({
      where: { idempotencyKey: workoutReceivedIdempotencyKey },
      select: { id: true, createdAt: true, status: true }
    })
    if (duplicateActivityDelivery) {
      logWorkoutInsightSkip({
        ...logContext,
        userId: workout.userId,
        reason: 'workout_received_activity_already_emailed',
        activityFingerprint: workoutReceivedFingerprint,
        duplicateDeliveryId: duplicateActivityDelivery.id,
        duplicateCreatedAt: duplicateActivityDelivery.createdAt.toISOString(),
        duplicateStatus: duplicateActivityDelivery.status
      })
      return { queued: false, reason: 'workout_received_activity_already_emailed' }
    }

    await queueEmail({
      userId: workout.userId,
      templateKey: 'WorkoutReceived',
      eventKey: `WORKOUT_RECEIVED_${workout.id}`,
      idempotencyKey: workoutReceivedIdempotencyKey,
      props: {
        ...(await buildWorkoutEmailProps(workout, user)),
        activityFingerprint: workoutReceivedFingerprint
      }
    })

    return { queued: true, templateKey: 'WorkoutReceived' }
  }

  // Analysing the backlog must not use up the cooldown that a current workout needs
  if (workout.date < getOldestEmailedWorkoutDate()) {
    logWorkoutInsightSkip({
      ...logContext,
      userId: workout.userId,
      workoutDate: workout.date.toISOString(),
      reason: 'workout_older_than_24_hours'
    })
    return { queued: false, reason: 'workout_older_than_24_hours' }
  }

  if (!user.aiAutoAnalyzeWorkouts) {
    logWorkoutInsightSkip({
      ...logContext,
      userId: workout.userId,
      aiAutoAnalyzeWorkouts: user.aiAutoAnalyzeWorkouts,
      reason: 'auto_ai_disabled'
    })
    return { queued: false, reason: 'auto_ai_disabled' }
  }

  await queueEmail({
    userId: workout.userId,
    templateKey: 'WorkoutAnalysisReady',
    eventKey: `WORKOUT_INSIGHTS_READY_${workout.id}`,
    idempotencyKey: workoutAnalysisIdempotencyKey,
    props: await buildWorkoutEmailProps(workout, user)
  })

  return { queued: true, templateKey: 'WorkoutAnalysisReady' }
}

export async function queueThresholdUpdateEmail(options: {
  userId: string
  workoutId: string
  recommendationId?: string
  metric: 'LTHR' | 'FTP' | 'MAX_HR' | 'THRESHOLD_PACE'
  oldValue: number
  newValue: number
  unit: string
  peakValue: number
  peakDurationMinutes?: number
  sportProfileName?: string
}) {
  const { userId, workoutId, metric, oldValue, newValue, unit, peakValue, sportProfileName } =
    options
  const isPace = metric === 'THRESHOLD_PACE'

  const [workout, user, pref] = await Promise.all([
    prisma.workout.findUnique({
      where: { id: workoutId },
      select: { title: true, date: true, durationSec: true, elapsedTimeSec: true }
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, deactivatedAt: true, distanceUnits: true }
    }),
    prisma.emailPreference.findUnique({
      where: {
        userId_channel: {
          userId,
          channel: 'EMAIL'
        }
      }
    })
  ])

  if (!workout || !user) return { queued: false, reason: 'workout_or_user_not_found' }
  if (user.deactivatedAt) return { queued: false, reason: 'user_deactivated' }

  if (!isRecentForNotices(workout)) {
    return { queued: false, reason: 'workout_older_than_24_hours' }
  }

  // Check preferences
  if (pref?.globalUnsubscribe || pref?.thresholdUpdates === false) {
    return { queued: false, reason: 'preference_disabled' }
  }

  // Pace improves as its seconds go down, so the change is the one of the speed
  const improvement = isPace ? oldValue / newValue : newValue / oldValue
  const percentIncrease = oldValue > 0 ? Math.round((improvement - 1) * 100) : undefined
  const shownValue = (value: number) => {
    if (!isPace) return value
    return value > 0 ? formatPromptPace(value, user.distanceUnits).split('/')[0]! : '–'
  }
  const baseUrl = process.env.NUXT_PUBLIC_SITE_URL || 'https://coachwatts.com'

  await queueEmail({
    userId,
    templateKey: 'ThresholdUpdateDetected',
    eventKey: `THRESHOLD_UPDATE_${metric}_${workoutId}`,
    idempotencyKey: `threshold-update:${metric}:${workoutId}`,
    props: {
      name: user.name || 'Athlete',
      workoutId,
      workoutTitle: workout.title || 'Workout',
      metricLabel: THRESHOLD_LABELS[metric],
      sportProfileName,
      oldValue: shownValue(oldValue),
      newValue: shownValue(newValue),
      // Delivery checks that this is still what is recommended
      thresholdValue: newValue,
      unit: isPace ? (user.distanceUnits === 'Miles' ? '/mi' : '/km') : unit,
      peakValue: shownValue(peakValue),
      peakDurationMinutes: options.peakDurationMinutes,
      percentIncrease,
      workoutUrl: `${baseUrl}/workouts/${workoutId}`,
      ...(options.recommendationId && {
        recommendationUrl: `${baseUrl}/recommendations/${options.recommendationId}`
      })
    }
  })

  return { queued: true, templateKey: 'ThresholdUpdateDetected' }
}
