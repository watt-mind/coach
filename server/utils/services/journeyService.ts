import { prisma } from '../db'
import { metabolicService } from './metabolicService'
import { changesFueling } from './remediationService'
import { journeyEventKind } from '../../../shared/journey-events'
import { getUserTimezone, getUserLocalDate, formatUserDate, parseDateTimeInTimezone } from '../date'
import { refreshStoredFuelingPlans } from '../nutrition/refresh-stored-fueling'
import type { JourneyEventType, JourneyEventCategory } from '@prisma/client'

/** The longest recording that is expected to still run into a later period. */
const MAX_SESSION_MS = 48 * 60 * 60 * 1000

export interface WellnessEventInput {
  creationId?: string
  userId: string
  timestamp: Date
  eventType: JourneyEventType
  category: JourneyEventCategory
  severity: number
  description?: string
  /** An identical event this close to `timestamp` is the same one logged again. */
  repeatWindowMs?: number
}

/**
 * The stored plans of the days within a symptom's 24 hours follow it. Pass the event as it was
 * and as it is after a change; nothing happens unless one of them changes the fueling.
 */
export async function refreshFuelingAfterSymptom(
  userId: string,
  events: Array<{
    timestamp: Date
    category: JourneyEventCategory
    eventType?: JourneyEventType | null
    severity: number
  }>
) {
  if (!events.some(changesFueling)) return

  try {
    const timezone = await getUserTimezone(userId)
    const days = events.flatMap(({ timestamp }) => {
      const day = getUserLocalDate(timezone, timestamp)
      const nextDay = new Date(day)
      nextDay.setUTCDate(day.getUTCDate() + 1)
      return [day, nextDay]
    })
    await refreshStoredFuelingPlans(userId, days, 'JourneyService', { includePast: true })
  } catch (error) {
    // The event is saved; only the plans are late.
    console.error('[JourneyService] Failed to refresh the fueling plans:', error)
  }
}

/**
 * The explanation of an event belongs to its time and kind. Returns the new one to store when a
 * correction changes either, else nothing.
 */
export async function reexplainedFields(
  userId: string,
  before: { timestamp: Date; category: JourneyEventCategory; eventType: JourneyEventType },
  after: { timestamp: Date; category: JourneyEventCategory; eventType: JourneyEventType }
) {
  if (
    before.timestamp.getTime() === after.timestamp.getTime() &&
    journeyEventKind(before) === journeyEventKind(after)
  ) {
    return null
  }
  const { metabolicSnapshot, suspectedTriggerId, analysis, remediation } =
    await journeyService.explainEvent(userId, after)
  return {
    data: { metabolicSnapshot, suspectedTriggerId: suspectedTriggerId ?? null },
    analysis,
    remediation
  }
}

export const journeyService = {
  /**
   * Records a wellness event and performs metabolic Root Cause Analysis (RCA).
   */
  async recordEvent(input: WellnessEventInput) {
    const { userId, timestamp, eventType, category, severity, description } = input
    const repeatWindowMs = input.repeatWindowMs || 0
    const { metabolicSnapshot, suspectedTriggerId, analysis, remediation } =
      await this.explainEvent(userId, { timestamp, category, eventType })

    // 3. Persist Event, once. The lock makes a repeated call wait and then find the first one.
    const event = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wellness-event:${userId}`}))`

      const existing = await tx.athleteJourneyEvent.findFirst({
        where: input.creationId
          ? { userId, id: input.creationId }
          : {
              userId,
              eventType,
              category,
              severity,
              description: description ?? null,
              timestamp: {
                gte: new Date(timestamp.getTime() - repeatWindowMs),
                lte: new Date(timestamp.getTime() + repeatWindowMs)
              }
            }
      })
      if (existing) return existing

      return tx.athleteJourneyEvent.create({
        data: {
          ...(input.creationId && { id: input.creationId }),
          userId,
          timestamp,
          eventType,
          category,
          severity,
          description,
          metabolicSnapshot,
          suspectedTriggerId
        }
      })
    })

    await refreshFuelingAfterSymptom(userId, [event])

    return {
      event,
      rca: analysis,
      remediation
    }
  },

  /** The metabolic state at the moment of an event, and what may have caused it. */
  async explainEvent(
    userId: string,
    {
      timestamp,
      category,
      eventType
    }: { timestamp: Date; category: JourneyEventCategory; eventType: JourneyEventType }
  ) {
    const timezone = await getUserTimezone(userId)

    // We fetch the metabolic state for the day to get accurate starting points
    const dateUtc = getUserLocalDate(timezone, timestamp)

    const state = await metabolicService.getMetabolicStateForDate(userId, dateUtc)
    const { points } = await metabolicService.getDailyTimeline(
      userId,
      dateUtc,
      state.startingGlycogen,
      state.startingFluid,
      timestamp // Simulate up to the event timestamp
    )

    // Find the point closest to the event timestamp
    const snapshot =
      [...points].reverse().find((p) => p.timestamp <= timestamp.getTime()) || points[0]

    // Root Cause Analysis (lookback 4 hours)
    const lookbackStart = new Date(timestamp.getTime() - 4 * 60 * 60 * 1000)
    const rca = await this.performRCA(
      userId,
      journeyEventKind({ category, eventType }),
      timestamp,
      lookbackStart,
      snapshot,
      timezone
    )

    return {
      ...rca,
      metabolicSnapshot: {
        glycogenLevel: snapshot?.level,
        fluidDeficit: snapshot?.fluidDeficit,
        kcalBalance: snapshot?.kcalBalance,
        carbBalance: snapshot?.carbBalance
      } as any
    }
  },

  /** Logged food and drink of the days that the period touches, with the time of each. */
  async getTimedIntake(userId: string, from: Date, to: Date, timezone: string) {
    const toDay = (date: Date) => new Date(`${formatUserDate(date, timezone)}T00:00:00Z`)
    const days = await prisma.nutrition.findMany({
      where: { userId, date: { gte: toDay(from), lte: toDay(to) } }
    })

    return days.flatMap((day) =>
      [day.breakfast, day.lunch, day.dinner, day.snacks].flatMap((meal) =>
        (Array.isArray(meal) ? (meal as any[]) : []).flatMap((item) => {
          const at = parseDateTimeInTimezone(item?.logged_at || item?.date, timezone, day.date)
          return at ? [{ at: at.getTime(), carbs: Number(item.carbs) || 0 }] : []
        })
      )
    )
  },

  /**
   * Performs Root Cause Analysis for a specific symptom.
   */
  async performRCA(
    userId: string,
    /** As `journeyEventKind` gives it: an illness or a note gets no fatigue explanation. */
    kind: string,
    timestamp: Date,
    lookbackStart: Date,
    snapshot: any,
    timezone: string
  ) {
    let analysis = ''
    let remediation = ''
    let suspectedTriggerId: string | undefined

    // Sessions that run into the lookback window, also those that started long before it
    const started = await prisma.workout.findMany({
      where: {
        userId,
        isDuplicate: false,
        date: {
          gte: new Date(lookbackStart.getTime() - MAX_SESSION_MS),
          lte: timestamp
        }
      }
    })
    const workouts = started.filter(
      (w) => w.date.getTime() + (w.durationSec || 0) * 1000 >= lookbackStart.getTime()
    )

    if (kind === 'GI_DISTRESS') {
      // Check for high intra-workout carbs (> 90g/hr), from what was logged as eaten
      const sessions = workouts.filter((w) => w.durationSec && w.durationSec > 0)
      const loggedItems = sessions.length
        ? await this.getTimedIntake(userId, lookbackStart, timestamp, timezone)
        : []
      let highRate: number | null = null
      let intakeUnknown = false

      for (const w of sessions) {
        const start = Math.max(w.date.getTime(), lookbackStart.getTime())
        const end = Math.min(w.date.getTime() + w.durationSec! * 1000, timestamp.getTime())
        const carbs = loggedItems
          .filter((item) => item.at >= start && item.at <= end)
          .reduce((sum, item) => sum + item.carbs, 0)

        if (carbs <= 0) {
          intakeUnknown = true
          continue
        }
        // Under an hour, one gel taken at once would read as a very high hourly rate
        const rate = carbs / Math.max(1, (end - start) / 3600000)
        if (rate > 90) {
          highRate = Math.round(rate)
          suspectedTriggerId = w.id
          break
        }
      }

      if (highRate !== null) {
        analysis = `Your logged carbohydrate intake during the session was about ${highRate}g/hr, above 90g/hr.`
        remediation = 'Try capping your intake at 80g/hr next time to build gut tolerance.'
      } else if (intakeUnknown) {
        analysis =
          'No carbohydrate intake was logged during your session, so it cannot be checked as a cause.'
        remediation = 'Log what you eat and drink during sessions so patterns can be spotted.'
      } else {
        analysis = 'No obvious metabolic red flags for GI distress in the last 4 hours.'
        remediation =
          'Monitor your next meal for fiber or fat content which can also cause distress.'
      }
    } else if (kind === 'FATIGUE' || kind === 'MUSCLE_PAIN') {
      const isGlycogenLow = snapshot && snapshot.level < 20
      const isFluidDebtHigh = snapshot && snapshot.fluidDeficit > 2000

      if (isGlycogenLow) {
        analysis = `Your glycogen tank was very low (${snapshot.level}%) when you felt this way.`
        remediation = 'Increase your immediate carbohydrate intake to accelerate recovery.'
      } else if (isFluidDebtHigh) {
        analysis = `Your fluid debt was significant (${snapshot.fluidDeficit}ml) at the time of the event.`
        remediation = 'Focus on rehydration with electrolytes over the next 2 hours.'
      } else {
        analysis = 'Your energy and hydration levels seemed stable.'
        remediation =
          'This might be cumulative fatigue. Consider an extra rest day or Z1 recovery session.'
      }
    }

    return { analysis, remediation, suspectedTriggerId }
  }
}
