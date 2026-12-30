import { logger } from '@trigger.dev/sdk/v3'
import type { EmailPreference } from '@prisma/client'
import { formatDateUTC } from './date'
import { prisma } from './db'
import { isWithinPreferredEmailTime } from './email-schedule'
import { dispatchTask } from './task-dispatcher'

/** One email per athlete and local day, whichever path sends it. `today` is a stored day. */
export const dailyRecommendationEmailKey = (userId: string, today: Date) =>
  `daily-recommendation:${userId}:${formatDateUTC(today, 'yyyy-MM-dd')}`

/** The decision as the email words it. Without a planned workout there is nothing to modify. */
export function getDecisionLabel(recommendation: string, hasPlannedWorkout: boolean) {
  return !hasPlannedWorkout && recommendation === 'modify'
    ? 'OPTIONAL SESSION'
    : recommendation.toUpperCase().replace('_', ' ')
}

/**
 * Opening the settings page stores a row with the defaults, and this email used to be on by default.
 * Only a save, which always shows and sends this setting, moves the consent date away from the
 * creation date. Unsubscribing moves it too, so that switches an unchosen daily email off.
 */
export const wantsDailyEmail = (
  preference: Pick<EmailPreference, 'dailyCoach' | 'createdAt' | 'consentUpdatedAt'>
) =>
  preference.dailyCoach &&
  preference.consentUpdatedAt.getTime() - preference.createdAt.getTime() > 1000

type DailyRecommendationEmail = {
  userId: string
  /** The athlete's calendar day as UTC midnight. */
  today: Date
  eventKey: string
  decision: string
  reasoning: string
}

export async function queueDailyRecommendationEmail(
  email: DailyRecommendationEmail & { name: string | null; delay?: number }
) {
  const { userId, today, eventKey, decision, reasoning, name, delay } = email
  const key = dailyRecommendationEmailKey(userId, today)
  await dispatchTask(
    'send-email',
    {
      userId,
      templateKey: 'DailyRecommendation',
      eventKey,
      idempotencyKey: key,
      audience: 'ENGAGEMENT',
      subject: `Today's training: ${decision}`,
      props: {
        name: name || '',
        localDay: today.toISOString().slice(0, 10),
        date: formatDateUTC(today, 'EEEE, MMM d'),
        recommendation: decision,
        reasoning,
        unsubscribeUrl: `${process.env.NUXT_PUBLIC_SITE_URL || 'https://coachwatts.com'}/profile/settings?tab=communication`
      }
    },
    {
      // Not the key alone: the queue keeps a finished job, also one that sent nothing.
      id: `${key}:${eventKey}`,
      tags: [`user:${userId}`],
      retry: { maxAttempts: 3 },
      ...(delay ? { delay } : {})
    }
  )
}

/**
 * Emails a recommendation that has just been generated, if the athlete wants it now. A failure is
 * only logged: the recommendation itself is saved.
 */
export async function emailNewRecommendation(
  email: DailyRecommendationEmail & {
    source: string
    timezone: string
    preferences: Pick<
      EmailPreference,
      | 'dailyCoach'
      | 'globalUnsubscribe'
      | 'dailyCoachDays'
      | 'dailyCoachTime'
      | 'createdAt'
      | 'consentUpdatedAt'
    > | null
    /** The run was started for the email of this day (yyyy-MM-dd), so it may finish late. */
    emailForDay?: string
  }
) {
  const { source, timezone, preferences, emailForDay, ...content } = email
  const { userId, today, eventKey } = content

  if (
    source !== 'AUTOMATIC' ||
    !preferences ||
    !wantsDailyEmail(preferences) ||
    preferences.globalUnsubscribe
  ) {
    logger.log('Skipping email trigger: Source is MANUAL or preferences disabled.', {
      source,
      dailyCoachEnabled: preferences?.dailyCoach
    })
    return
  }

  const todayDayName = formatDateUTC(today, 'EEEE').toUpperCase()
  const isTimeToSend =
    emailForDay === formatDateUTC(today, 'yyyy-MM-dd') ||
    isWithinPreferredEmailTime({
      timezone,
      preferredTime: preferences.dailyCoachTime,
      // As early as the scheduled job would send it
      leadMinutes: 15
    })

  if (!preferences.dailyCoachDays.includes(todayDayName) || !isTimeToSend) {
    logger.log('Skipping email: not in scheduled day/time window.', {
      todayDayName,
      scheduledDays: preferences.dailyCoachDays,
      preferredTime: preferences.dailyCoachTime
    })
    return
  }

  logger.log(`Triggering daily recommendation email for ${todayDayName}`)
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, deactivatedAt: true }
    })
    // Syncs go on for a deactivated account.
    if (user && !user.deactivatedAt)
      await queueDailyRecommendationEmail({ ...content, name: user.name })
  } catch (error) {
    logger.warn('Failed to trigger daily recommendation email', { userId, eventKey, error })
  }
}
