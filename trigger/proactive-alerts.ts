import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { isUnwellEvent } from '../shared/journey-events'
import { WORKOUT_LOAD_SELECT } from '../shared/training-load'
import { getCalendarNoteDisplayEndDate } from '../server/utils/calendar-notes'
import { coachNotice } from '../server/utils/coach-notices'
import {
  formatDateUTC,
  formatUserTime,
  getStartOfDaysAgoUTC,
  getTimestampDateKey,
  getUserLocalDate
} from '../server/utils/date'
import { prisma } from '../server/utils/db'
import { sendExpoPushToUser } from '../server/utils/expo-push'
import { shouldIngestActivities } from '../server/utils/integration-settings'
import { createUserNotification } from '../server/utils/notifications'
import {
  findProactiveAlerts,
  LOAD_DAYS,
  SESSION_DAYS,
  WELLNESS_DAYS,
  type ProactiveAlert
} from '../server/utils/proactive-alerts'
import { resolveEffectiveTierForUser } from '../server/utils/quotas/engine'
import { recentlyUsedWhere } from '../server/utils/recent-use'
import { OPEN_PLANNED_WORKOUT_WHERE } from '../server/utils/recommendation-guardrails'
import { calculatePMCForDateRange, getInitialPMCValues } from '../server/utils/training-stress'

const DAY_MS = 24 * 60 * 60 * 1000
const AUDIT_ACTION = 'PROACTIVE_ALERT'
/** After the morning sync. Later runs find data that came in late. */
const LOCAL_HOURS = ['09', '10', '11']
/** The same alert comes back after a week at the earliest. */
const REPEAT_DAYS = 7
const MAX_ALERTS_PER_WEEK = 3
const DAY_OFF_CATEGORIES = ['SICK', 'INJURED', 'HOLIDAY']
/** A connection that has not imported for longer was given up, and others bring the activities. */
const FAILED_SOURCE_DAYS = 30

const LOOKS: Record<ProactiveAlert['kind'], { icon: string; link: string }> = {
  hrv: { icon: 'i-ph-heartbeat-bold', link: '/today' },
  sleep: { icon: 'i-ph-moon-bold', link: '/today' },
  load: { icon: 'i-ph-trend-up-bold', link: '/today' },
  missed: { icon: 'i-ph-calendar-x-bold', link: '/plan' }
}

const daysBefore = (day: Date, days: number) => new Date(day.getTime() - days * DAY_MS)

async function loadInputs(userId: string, timezone: string, now: Date) {
  const today = getUserLocalDate(timezone, now)
  const firstLoadDay = daysBefore(today, LOAD_DAYS)
  const weekStart = daysBefore(today, SESSION_DAYS)
  const [initial, wellness, openSessions, workouts, notes, journeyEvents, sources] =
    await Promise.all([
      getInitialPMCValues(userId, firstLoadDay, undefined, { timezone }),
      prisma.wellness.findMany({
        where: { userId, date: { gte: daysBefore(today, WELLNESS_DAYS), lte: today } },
        select: {
          date: true,
          hrv: true,
          hrvSdnn: true,
          sleepSecs: true,
          sleepHours: true,
          tags: true,
          injury: true
        }
      }),
      prisma.plannedWorkout.findMany({
        where: { userId, date: { gte: weekStart, lt: today }, ...OPEN_PLANNED_WORKOUT_WHERE },
        select: { date: true, type: true, durationSec: true, tss: true, workIntensity: true }
      }),
      prisma.workout.findMany({
        where: {
          userId,
          isDuplicate: false,
          date: { gte: getStartOfDaysAgoUTC(timezone, SESSION_DAYS + 1, now) }
        },
        select: {
          date: true,
          type: true,
          durationSec: true,
          plannedWorkoutId: true,
          ...WORKOUT_LOAD_SELECT
        }
      }),
      prisma.calendarNote.findMany({
        where: {
          userId,
          category: { in: DAY_OFF_CATEGORIES },
          // Notes hold calendar days at UTC midnight, like `today`.
          startDate: { lte: today },
          OR: [{ endDate: null, startDate: { gte: weekStart } }, { endDate: { gte: weekStart } }]
        },
        select: { startDate: true, endDate: true, source: true, rawJson: true }
      }),
      prisma.athleteJourneyEvent.findMany({
        where: {
          userId,
          timestamp: { gte: getStartOfDaysAgoUTC(timezone, SESSION_DAYS, now), lte: now }
        },
        select: { timestamp: true, category: true, eventType: true }
      }),
      prisma.integration.findMany({
        where: {
          userId,
          // It has no activities.
          provider: { not: 'ultrahuman' },
          lastSyncAt: { gte: daysBefore(now, FAILED_SOURCE_DAYS) },
          // A retry that runs right now keeps the error of the last one.
          OR: [{ syncStatus: 'FAILED' }, { syncStatus: 'SYNCING', errorMessage: { not: null } }]
        },
        select: { provider: true, ingestWorkouts: true, settings: true }
      })
    ])
  const localDay = ({ date }: { date: Date }) => getTimestampDateKey(date, timezone)
  const loads = await calculatePMCForDateRange(
    firstLoadDay,
    daysBefore(today, 1),
    userId,
    initial.ctl,
    initial.atl,
    undefined,
    { timezone }
  )
  return {
    today,
    loads,
    activitySyncFailed: sources.some(({ provider, ingestWorkouts, settings }) =>
      shouldIngestActivities(provider, ingestWorkouts, settings as Record<string, unknown> | null)
    ),
    wellness,
    openSessions,
    trainedDays: new Set(workouts.map(localDay)),
    unplannedWorkouts: workouts
      .filter((w) => !w.plannedWorkoutId)
      .map((w) => ({ ...w, day: localDay(w) })),
    daysOff: new Set([
      ...notes
        // An imported all-day note ends at the midnight after its last day.
        .filter((note) => (getCalendarNoteDisplayEndDate(note) ?? note.startDate) >= weekStart)
        .map(({ startDate }) => formatDateUTC(startDate)),
      ...journeyEvents
        .filter(isUnwellEvent)
        .map(({ timestamp }) => getTimestampDateKey(timestamp, timezone))
    ])
  }
}

async function sendAlert(userId: string, language: string | null, alert: ProactiveAlert) {
  // Logged first: a failure must not send the same alert again every hour.
  await prisma.auditLog.create({
    data: {
      userId,
      action: AUDIT_ACTION,
      resourceType: 'UserNotification',
      metadata: { kind: alert.kind }
    }
  })
  const { title, message } = coachNotice(language, alert)
  const { icon, link } = LOOKS[alert.kind]
  const notification = await createUserNotification(userId, { title, message, icon, link })
  await sendExpoPushToUser(userId, {
    title,
    body: message,
    type: 'COACH_MESSAGE',
    path: link,
    notificationId: notification.id
  })
}

// A plain `task()`: cw:worker schedules it hourly from the `schedule.cron` entry in
// server/utils/task-manifest.json (see trial-ending-reminder.ts, CW-188).
export const proactiveAlertsCron = task({
  id: 'proactive-alerts-cron',
  maxDuration: 600,
  run: async () => {
    const now = new Date()
    const athletes = await prisma.user.findMany({
      where: {
        deactivatedAt: null,
        aiProactivityEnabled: true,
        AND: [
          recentlyUsedWhere(now),
          // Narrows it down only; the plan that counts is resolved below.
          {
            OR: [
              { subscriptionTier: 'PRO' },
              { subscriptionStatus: 'CONTRIBUTOR' },
              { partnerCampaignRedemptions: { some: {} } }
            ]
          }
        ]
      },
      select: {
        id: true,
        timezone: true,
        uiLanguage: true,
        planProposals: {
          where: {
            kind: { in: ['MISSED', 'LOW_WEEK'] },
            createdAt: { gte: new Date(now.getTime() - REPEAT_DAYS * DAY_MS) }
          },
          select: { id: true },
          take: 1
        },
        auditLogs: {
          where: {
            action: AUDIT_ACTION,
            // Half a day less, so that an alert of this hour can come back on the same weekday.
            createdAt: { gte: new Date(now.getTime() - (REPEAT_DAYS - 0.5) * DAY_MS) }
          },
          select: { createdAt: true, metadata: true }
        }
      }
    })

    const counts = { checked: 0, sent: 0, failed: 0 }
    for (const {
      id: userId,
      timezone: storedTimezone,
      uiLanguage,
      auditLogs,
      planProposals
    } of athletes) {
      const timezone = storedTimezone || 'UTC'
      try {
        if (!LOCAL_HOURS.includes(formatUserTime(now, timezone, 'HH'))) continue
        if (auditLogs.length >= MAX_ALERTS_PER_WEEK) continue
        const today = getTimestampDateKey(now, timezone)
        if (auditLogs.some((log) => getTimestampDateKey(log.createdAt, timezone) === today)) {
          continue
        }
        if ((await resolveEffectiveTierForUser(userId)) !== 'PRO') continue

        counts.checked++
        const recentKinds = new Set(auditLogs.map(({ metadata }) => (metadata as any)?.kind))
        const alerts = findProactiveAlerts(await loadInputs(userId, timezone, now))
        // The suggestion on Today already is about the missed sessions.
        if (planProposals.length) recentKinds.add('missed')
        // One a day: the most important one that is new.
        const alert = alerts.find(({ kind }) => !recentKinds.has(kind))
        if (!alert) continue
        await sendAlert(userId, uiLanguage, alert)
        counts.sent++
      } catch (error) {
        counts.failed++
        logger.error('Proactive alert check failed', { userId, error })
      }
    }

    logger.log('Proactive alerts', counts)
    return { success: counts.failed === 0, ...counts }
  }
})
