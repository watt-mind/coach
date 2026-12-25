import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import {
  DEFAULT_TIMEZONE,
  getUserTimezone,
  getUserLocalDate,
  formatUserTime
} from '../server/utils/date'
import { metabolicService } from '../server/utils/services/metabolicService'
import { prisma } from '../server/utils/db'

const DAY_MS = 24 * 60 * 60 * 1000

/** Local hour of the warning: late enough to know the day, early enough to still eat. */
const ALERT_HOUR = '19'

// Scheduled hourly by cw:worker (see server/utils/task-manifest.json), so that every timezone is
// reached on the evening before the session.
export const criticalFuelingAlertCron = task({
  id: 'critical-fueling-alert-cron',
  run: async () => {
    const now = new Date()
    // Only athletes with a hard early session near now, so that few need a simulation. Every
    // athlete's tomorrow lies within this range of stored days.
    const candidates = await prisma.plannedWorkout.findMany({
      where: {
        date: { gte: new Date(now.getTime() - DAY_MS), lte: new Date(now.getTime() + 2 * DAY_MS) },
        workIntensity: { gte: 0.85 },
        durationSec: { gte: 45 * 60 },
        user: { deactivatedAt: null, nutritionTrackingEnabled: true }
      },
      distinct: ['userId'],
      select: {
        userId: true,
        user: { select: { timezone: true } }
      }
    })

    let checked = 0
    let failed = 0
    for (const candidate of candidates) {
      const { userId } = candidate
      try {
        const timezone =
          candidate.user !== undefined
            ? candidate.user?.timezone || DEFAULT_TIMEZONE
            : await getUserTimezone(userId)
        if (formatUserTime(now, timezone).slice(0, 2) !== ALERT_HOUR) continue

        const tomorrow = new Date(getUserLocalDate(timezone).getTime() + DAY_MS)
        const startingGlycogen = await metabolicService.getExpectedStartingGlycogen(
          userId,
          tomorrow,
          now
        )
        await metabolicService.checkCriticalAlerts(userId, startingGlycogen, tomorrow)
        checked++
      } catch (error) {
        failed++
        logger.error('Critical fueling check failed', { userId, error })
      }
    }

    return { success: failed === 0, checked, failed }
  }
})
