import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { coachNotice } from '../server/utils/coach-notices'
import { formatUserTime } from '../server/utils/date'
import { prisma } from '../server/utils/db'
import { sendExpoPushToUser } from '../server/utils/expo-push'
import { createUserNotification } from '../server/utils/notifications'
import { preparePlanProposal } from '../server/utils/plan-proposals'
import { recentlyUsedWhere } from '../server/utils/recent-use'

/** After the morning sync, before proactive-alerts.ts in the same hour. */
const LOCAL_HOURS = ['09', '10', '11']

/** The first version of the mobile app that shows the suggestion on Today (CW-1400). */
const MIN_APP_VERSION = '0.1.3'

// A plain `task()`: cw:worker schedules it hourly from the `schedule.cron` entry in
// server/utils/task-manifest.json (see trial-ending-reminder.ts, CW-188).
export const planProposalsCron = task({
  id: 'plan-proposals-cron',
  maxDuration: 600,
  run: async () => {
    const now = new Date()
    const athletes = await prisma.user.findMany({
      where: {
        deactivatedAt: null,
        trainingPlans: { some: { status: 'ACTIVE', isTemplate: false } },
        ...recentlyUsedWhere(now)
      },
      select: { id: true, timezone: true, uiLanguage: true }
    })

    const counts = { checked: 0, created: 0, failed: 0 }
    for (const { id: userId, timezone: storedTimezone, uiLanguage } of athletes) {
      const timezone = storedTimezone || 'UTC'
      try {
        if (!LOCAL_HOURS.includes(formatUserTime(now, timezone, 'HH'))) continue
        counts.checked++
        const { created, announce } = await preparePlanProposal(userId, timezone, now)
        if (!created) continue
        counts.created++
        if (!announce) continue
        const { title, message } = coachNotice(uiLanguage, { kind: 'proposal' })
        const link = '/today'
        const notification = await createUserNotification(userId, {
          title,
          message,
          icon: 'i-ph-calendar-check-bold',
          link
        })
        await sendExpoPushToUser(userId, {
          title,
          body: message,
          type: 'COACH_MESSAGE',
          path: link,
          notificationId: notification.id,
          minAppVersion: MIN_APP_VERSION
        })
      } catch (error) {
        counts.failed++
        logger.error('Plan proposal failed', { userId, error })
      }
    }

    logger.log('Plan proposals', counts)
    return { success: counts.failed === 0, ...counts }
  }
})
