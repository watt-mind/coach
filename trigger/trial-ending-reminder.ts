import { task, logger } from '@trigger.dev/sdk/v3'
import { prisma } from '../server/utils/db'
import { QUOTA_REGISTRY } from '../server/utils/quotas/registry'
import { formatUserDate } from '../server/utils/date'
import { getActivePromotionalGrant } from '../server/utils/partner-campaigns'
import { dispatchTask } from '../server/utils/task-dispatcher'
import { keepsAccessAfterTrial } from '../shared/effective-tier'

// Trials ending in two UTC days, plus those ending tomorrow so a run missed or failed on the
// previous day is caught up. Trials ending today or earlier are never included.
function getTrialEndingWindow(now = new Date()) {
  const windowStart = new Date(now)
  windowStart.setUTCDate(windowStart.getUTCDate() + 1)
  windowStart.setUTCHours(0, 0, 0, 0)

  const windowEnd = new Date(windowStart)
  windowEnd.setUTCDate(windowEnd.getUTCDate() + 2)

  return { windowStart, windowEnd }
}

function getReminderKey(userId: string, trialEndsAt: Date) {
  return `trial-ending:${userId}:${trialEndsAt.toISOString().slice(0, 10)}`
}

async function getWeeklyUsageSummary(userId: string) {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const rows = await prisma.llmUsage.groupBy({
    by: ['operation'],
    where: {
      userId,
      success: true,
      counted: true,
      createdAt: { gte: since }
    },
    _count: { _all: true },
    orderBy: { _count: { operation: 'desc' } },
    take: 4
  })

  return rows.map((row) => ({
    operation: row.operation.replace(/_/g, ' '),
    count: row._count._all
  }))
}

function formatSupporterHighlights() {
  const supporter = QUOTA_REGISTRY.SUPPORTER
  return [
    { label: 'Daily check-ins', value: `${supporter.daily_checkin?.limit ?? 0}/day` },
    {
      label: 'Activity recommendations',
      value: `${supporter.activity_recommendation?.limit ?? 0}/day`
    },
    { label: 'Workout analysis', value: `${supporter.workout_analysis?.limit ?? 0}/week` },
    { label: 'AI chat', value: `${supporter.chat?.limit ?? 0}/4h` }
  ]
}

// CW-188: This used to be a `schedules.task` with a declarative `cron`, which
// keeps re-registering an active schedule trigger on Trigger.dev Cloud every
// time it's deployed there. Actual scheduling now happens exclusively via
// cw:worker's Redis/BullMQ job scheduler (see cli/worker/start.ts,
// registerScheduledTasks), driven off the `schedule.cron` entry for this task
// id in server/utils/task-manifest.json. Keep this a plain `task()` so no
// declarative schedule gets synced back to Trigger.dev Cloud.
export const trialEndingReminderCron = task({
  id: 'trial-ending-reminder-cron',
  // Actual cron ("0 9 * * *", daily at 09:00 UTC) lives in
  // server/utils/task-manifest.json and is registered by cw:worker.
  run: async () => {
    const now = new Date()
    const { windowStart, windowEnd } = getTrialEndingWindow(now)

    const users = await prisma.user.findMany({
      where: {
        subscriptionTier: 'FREE',
        deactivatedAt: null,
        trialEndsAt: {
          gte: windowStart,
          lt: windowEnd
        }
      },
      select: {
        id: true,
        name: true,
        email: true,
        timezone: true,
        trialEndsAt: true,
        subscriptionTier: true,
        subscriptionStatus: true,
        subscriptionPeriodEnd: true
      }
    })

    logger.log('Trial ending reminder candidates', {
      count: users.length,
      windowStart: windowStart.toISOString(),
      windowEnd: windowEnd.toISOString()
    })

    const existingDeliveries = await prisma.emailDelivery.findMany({
      where: {
        idempotencyKey: {
          in: users.flatMap((user) =>
            user.trialEndsAt ? [getReminderKey(user.id, user.trialEndsAt)] : []
          )
        }
      },
      select: { idempotencyKey: true }
    })
    const existingKeys = new Set(existingDeliveries.map((delivery) => delivery.idempotencyKey))

    let dispatchedCount = 0
    let failedCount = 0
    let skippedCount = 0

    for (const user of users) {
      if (!user.trialEndsAt || existingKeys.has(getReminderKey(user.id, user.trialEndsAt))) {
        skippedCount++
        continue
      }

      try {
        const promotionalGrant = await getActivePromotionalGrant(user.id, user.trialEndsAt)
        if (keepsAccessAfterTrial({ ...user, promotionalGrant })) {
          skippedCount++
          continue
        }

        const trialEndKey = user.trialEndsAt.toISOString().slice(0, 10)
        const usageHighlights = await getWeeklyUsageSummary(user.id)

        await dispatchTask('send-email', {
          userId: user.id,
          templateKey: 'TrialEndingSoon',
          eventKey: `TRIAL_ENDING_${trialEndKey}`,
          idempotencyKey: getReminderKey(user.id, user.trialEndsAt),
          audience: 'ENGAGEMENT',
          subject: 'Your Coach Watts performance trial ends soon',
          props: {
            name: user.name || 'Athlete',
            trialEndInstant: user.trialEndsAt.toISOString(),
            trialEndsAt: formatUserDate(user.trialEndsAt, user.timezone || 'UTC', 'EEEE, MMMM d'),
            usageHighlights,
            supporterHighlights: formatSupporterHighlights(),
            pricingUrl: `${process.env.NUXT_PUBLIC_SITE_URL || 'https://coachwatts.com'}/settings/billing`
          }
        })
        dispatchedCount++
      } catch (error) {
        failedCount++
        logger.error('Failed to dispatch trial ending reminder', {
          userId: user.id,
          error
        })
      }
    }

    // Fail the run so the configured retries happen. Re-dispatching the successful users is safe:
    // every email carries a per-user, per-trial idempotency key.
    if (failedCount > 0) {
      throw new Error(
        `Trial ending reminder failed for ${failedCount} of ${users.length} users ` +
          `(${dispatchedCount} dispatched, ${skippedCount} skipped)`
      )
    }

    return {
      success: true,
      count: users.length,
      dispatchedCount,
      failedCount,
      skippedCount
    }
  }
})
