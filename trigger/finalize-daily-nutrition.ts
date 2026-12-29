import { logger, task } from '@trigger.dev/sdk/v3'
import { getUserTimezone, getUserLocalDate } from '../server/utils/date'
import { metabolicService } from '../server/utils/services/metabolicService'
import { prisma } from '../server/utils/db'
import { dispatchTask } from '../server/utils/task-dispatcher'
import { withFuelingPlanLock } from '../server/utils/nutrition/fueling-plan-lock'

const DAY_MS = 24 * 60 * 60 * 1000
/** How far back a night that did not run is made up for. */
const CATCH_UP_DAYS = 7

/** The ended days after the last closed one, oldest first. Each day starts from the one before. */
async function getDaysToClose(userId: string, lastEndedDay: Date): Promise<Date[]> {
  const lastClosed = await prisma.nutrition.findFirst({
    where: {
      userId,
      date: {
        gte: new Date(lastEndedDay.getTime() - CATCH_UP_DAYS * DAY_MS),
        lt: lastEndedDay
      },
      endingGlycogenPercentage: { not: null }
    },
    orderBy: { date: 'desc' },
    select: { date: true }
  })
  let firstDay: number
  if (lastClosed) {
    firstDay = lastClosed.date.getTime() + DAY_MS
  } else {
    const firstLog = await prisma.nutrition.findFirst({
      where: {
        userId,
        date: {
          gte: new Date(lastEndedDay.getTime() - (CATCH_UP_DAYS - 1) * DAY_MS),
          lt: lastEndedDay
        }
      },
      orderBy: { date: 'asc' },
      select: { date: true }
    })
    firstDay = firstLog?.date.getTime() ?? lastEndedDay.getTime()
  }

  const days: Date[] = []
  for (let t = firstDay; t <= lastEndedDay.getTime(); t += DAY_MS) {
    days.push(new Date(t))
  }
  return days
}

export const finalizeDailyNutritionTask = task({
  id: 'finalize-daily-nutrition',
  run: async (payload: { userId: string; date?: string }) => {
    const { userId, date } = payload
    // Read now, like finalizeDay does: with an older one a day could be closed that is still open.
    const timezone = await getUserTimezone(userId)
    const today = getUserLocalDate(timezone)
    // The nightly run closes the day that has ended; the current local day is still open everywhere.
    const days = date
      ? [new Date(date)]
      : await getDaysToClose(userId, new Date(today.getTime() - DAY_MS))

    logger.log('Finalizing nutrition', { userId, days: days.map((day) => day.toISOString()) })

    // A correction closes the days again under the same lock. Without it, one saved between the
    // read and the write of a day here would be lost.
    for (const day of days) {
      await withFuelingPlanLock(userId, () => metabolicService.finalizeDay(userId, day))
    }

    return {
      success: true
    }
  }
})

// CW-188: This used to be a `schedules.task` with a declarative `cron`, which
// keeps re-registering an active schedule trigger on Trigger.dev Cloud every
// time it's deployed there. Actual scheduling now happens exclusively via
// cw:worker's Redis/BullMQ job scheduler (see cli/worker/start.ts,
// registerScheduledTasks), driven off the `schedule.cron` entry for this task
// id in server/utils/task-manifest.json. Keep this a plain `task()` so no
// declarative schedule gets synced back to Trigger.dev Cloud.
export const finalizeDailyNutritionCron = task({
  id: 'finalize-daily-nutrition-cron',
  // Actual cron ("10 2 * * *", run daily at 02:10 UTC) lives in
  // server/utils/task-manifest.json and is registered by cw:worker.
  run: async () => {
    const users = await prisma.user.findMany({
      where: {
        deactivatedAt: null,
        nutritionTrackingEnabled: true
      },
      select: {
        id: true
      }
    })

    logger.log('Finalizing daily nutrition for users', { count: users.length })

    let dispatchedCount = 0
    let failedCount = 0
    const batchSize = 25
    for (let i = 0; i < users.length; i += batchSize) {
      const batch = users.slice(i, i + batchSize)
      const results = await Promise.all(
        batch.map(async (u) => {
          try {
            await dispatchTask('finalize-daily-nutrition', { userId: u.id })
            return true
          } catch (error) {
            logger.error('Failed to dispatch finalize-daily-nutrition', {
              userId: u.id,
              error
            })
            return false
          }
        })
      )

      for (const ok of results) {
        if (ok) dispatchedCount++
        else failedCount++
      }
    }

    if (failedCount > 0) {
      logger.warn('Finalize daily nutrition cron completed with partial failures', {
        count: users.length,
        dispatchedCount,
        failedCount
      })
    }

    return {
      success: failedCount === 0,
      count: users.length,
      dispatchedCount,
      failedCount
    }
  }
})
