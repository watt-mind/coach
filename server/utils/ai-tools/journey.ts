import { refuseWrite } from './write-refusal'
import { parseToolDateRange } from './date-range'
import { tool } from 'ai'
import { z } from 'zod/v3'
import {
  journeyService,
  reexplainedFields,
  refreshFuelingAfterSymptom
} from '../services/journeyService'
import {
  correctedEventType,
  deleteJourneyEventAsRead,
  JOURNEY_EVENT_EDIT_ATTEMPTS,
  updateJourneyEventAsRead
} from '../services/journey-event-edit'
import { prisma } from '../db'
import { journeyEventKind } from '../../../shared/journey-events'
import {
  getUserTimezone,
  getUserLocalDate,
  formatDateUTC,
  parseDateTimeInTimezone,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC
} from '../date'
import { momentOfCall } from './assumed-time'
import { FUTURE_RECOVERY_EVENT_ERROR, isFutureRecoveryEvent } from '../recovery-event-day'
import type { AiSettings } from '../ai-user-settings'
import type { ChatToolExecutionContext } from '../chat/turns'
import { JourneyEventType, JourneyEventCategory, type AthleteJourneyEvent } from '@prisma/client'

/**
 * The moment of an event. Times without an offset are the athlete's local time, a bare time belongs
 * to `day`, and a bare date means noon of it.
 */
function parseEventTime(value: string, timezone: string, day: Date) {
  const text = value.trim()
  return parseDateTimeInTimezone(
    /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T12:00` : text,
    timezone,
    day
  )
}

/**
 * A bare clock time is one of today. The day is added when the tool is called, so that an approval
 * shows it and a later one keeps it.
 */
const withToday = (value: string, timezone: string) => {
  const clock = /^(\d{1,2}):(\d{2}(:\d{2})?)$/.exec(value.trim())
  return clock
    ? `${formatDateUTC(getUserLocalDate(timezone))}T${clock[1]!.padStart(2, '0')}:${clock[2]}`
    : value
}

const invalidEventTime = (value: string) =>
  refuseWrite({
    error: `"${value}" is not a time. Nothing was saved. Use an ISO timestamp or HH:mm.`
  })

const futureEvent = { error: `${FUTURE_RECOVERY_EVENT_ERROR} Nothing was saved.` }

const eventChangedMeanwhile = () =>
  refuseWrite({
    error:
      'This event was changed in the meantime. Nothing was saved. Read it again, then make the change.'
  })

/** An approval covers only the event as the athlete was shown it. */
const refuseIfChanged = (
  options: { context?: unknown } | undefined,
  event: AthleteJourneyEvent
) => {
  const context = options?.context as Partial<ChatToolExecutionContext> | undefined
  const refusal = context?.refuseIfChanged?.(event)
  return refusal ? refuseWrite(refusal) : null
}

/** A retried or repeated call for an event without a time arrives within this. */
const UNTIMED_REPEAT_WINDOW_MS = 10 * 60 * 1000

export const journeyTools = (userId: string, timezone: string, aiSettings: AiSettings) => ({
  record_wellness_event: tool({
    description:
      'Record a subjective wellness event, symptom, or recovery note (e.g., GI distress, muscle pain, fatigue). This tool performs a metabolic Root Cause Analysis (RCA) to explain why the user might be feeling this way. For a value or rating of a whole day, such as hours slept, resting heart rate or "my stress is 8 out of 10", use update_daily_wellness instead.',
    inputSchema: z
      .object({
        timestamp: z
          .string()
          .transform((value) => withToday(value, timezone))
          .optional()
          .describe('ISO timestamp or time string (HH:mm) of the event. Defaults to now.'),
        event_type: z
          .nativeEnum(JourneyEventType)
          .describe(
            'The type of event (SYMPTOM, WELLNESS_CHECK, RECOVERY_NOTE). With the category FATIGUE it decides the meaning: WELLNESS_CHECK is an illness (cold, fever, flu), SYMPTOM is tiredness, RECOVERY_NOTE is a general note.'
          ),
        category: z
          .nativeEnum(JourneyEventCategory)
          .describe(
            'The category of the feeling (GI_DISTRESS, MUSCLE_PAIN, FATIGUE, SLEEP, MOOD, etc.). Illness is FATIGUE with the event type WELLNESS_CHECK. Use MUSCLE_PAIN with WELLNESS_CHECK only for an explicitly reported injury. Use MUSCLE_PAIN with SYMPTOM for soreness.'
          ),
        severity: z
          .number()
          .min(1)
          .max(10)
          .describe('The severity of the symptom from 1 (mild) to 10 (extreme)'),
        description: z.string().optional().describe('Raw user description of the feeling')
      })
      .transform((input) =>
        input.timestamp ? input : { ...input, assumed_time: momentOfCall(timezone) }
      ),
    execute: async (input) => {
      const { timestamp, event_type, category, severity, description, assumed_time } =
        input as typeof input & { assumed_time?: string }
      const time = timestamp || assumed_time
      const eventTime = time
        ? parseEventTime(time, timezone, getUserLocalDate(timezone))
        : new Date()
      if (!eventTime) return invalidEventTime(timestamp!)
      if (isFutureRecoveryEvent(eventTime, timezone)) return futureEvent

      const result = await journeyService.recordEvent({
        userId,
        timestamp: eventTime,
        eventType: event_type,
        category,
        severity,
        description,
        ...(timestamp ? {} : { repeatWindowMs: UNTIMED_REPEAT_WINDOW_MS })
      })

      return {
        message: `Successfully logged ${journeyEventKind({ category, eventType: event_type }).toLowerCase()} event.`,
        event: {
          id: result.event.id,
          timestamp: result.event.timestamp,
          category: result.event.category,
          kind: journeyEventKind(result.event),
          severity: result.event.severity
        },
        analysis: result.rca,
        remediation: result.remediation
      }
    }
  }),

  get_wellness_events: tool({
    description:
      'Retrieve a list of logged wellness events (symptoms, notes, checks) for a specific date range. Use this when the user asks "What did I log recently?" or "When did I last have GI distress?".',
    inputSchema: z.object({
      start_date: z.string().describe('Start date in ISO format (YYYY-MM-DD)'),
      end_date: z
        .string()
        .optional()
        .describe('End date in ISO format (YYYY-MM-DD). Defaults to start_date'),
      category: z
        .nativeEnum(JourneyEventCategory)
        .optional()
        .describe('Filter by specific category')
    }),
    execute: async ({ start_date, end_date, category }) => {
      const range = parseToolDateRange(start_date, end_date || start_date)
      if ('error' in range) return range.error
      const start = getStartOfLocalDateUTC(timezone, start_date)
      const end = getEndOfLocalDateUTC(timezone, end_date || start_date)

      const events = await prisma.athleteJourneyEvent.findMany({
        where: {
          userId,
          timestamp: {
            gte: start,
            lte: end
          },
          ...(category ? { category } : {})
        },
        orderBy: { timestamp: 'desc' }
      })

      if (events.length === 0) {
        return { message: 'No wellness events found for the specified criteria.' }
      }

      return {
        count: events.length,
        events: events.map((e) => ({
          id: e.id,
          timestamp: e.timestamp,
          kind: journeyEventKind(e),
          event_type: e.eventType,
          category: e.category,
          severity: e.severity,
          description: e.description,
          metabolic_snapshot: e.metabolicSnapshot
        }))
      }
    }
  }),

  update_wellness_event: tool({
    description:
      'Update an existing wellness event. Use this if the user wants to correct a mistake (e.g., "I meant severity 8, not 5") or add more details.',
    inputSchema: z.object({
      id: z.string().describe('The UUID of the event to update'),
      category: z.nativeEnum(JourneyEventCategory).optional(),
      event_type: z
        .nativeEnum(JourneyEventType)
        .optional()
        .describe(
          'With the category FATIGUE: WELLNESS_CHECK is an illness, SYMPTOM is tiredness, RECOVERY_NOTE is a general note. With MUSCLE_PAIN: WELLNESS_CHECK is an explicitly reported injury, SYMPTOM is soreness. A new category without an event type is saved as SYMPTOM.'
        ),
      severity: z.number().min(1).max(10).optional(),
      description: z.string().optional(),
      timestamp: z.string().optional().describe('ISO timestamp or time string (HH:mm)')
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ id, category, event_type, severity, description, timestamp }, options) => {
      for (let attempt = 0; attempt < JOURNEY_EVENT_EDIT_ATTEMPTS; attempt += 1) {
        const existing = await prisma.athleteJourneyEvent.findUnique({
          where: { id, userId }
        })

        if (!existing) {
          return refuseWrite({ error: 'Event not found or unauthorized.' })
        }

        if (
          ![category, event_type, severity, description, timestamp].some((v) => v !== undefined)
        ) {
          return refuseWrite({
            error:
              'No change given. Nothing was saved. Pass category, event_type, severity, description or timestamp.'
          })
        }

        const refusal = refuseIfChanged(options, existing)
        if (refusal) return refusal

        // A bare time keeps the event's local calendar day.
        const eventTime = timestamp
          ? parseEventTime(timestamp, timezone, getUserLocalDate(timezone, existing.timestamp))
          : existing.timestamp
        if (!eventTime) return invalidEventTime(timestamp!)
        if (isFutureRecoveryEvent(eventTime, timezone, existing.timestamp)) return futureEvent

        const eventType = correctedEventType(existing, { category, eventType: event_type })

        const explained = await reexplainedFields(userId, existing, {
          timestamp: eventTime,
          category: category ?? existing.category,
          eventType: eventType ?? existing.eventType
        })

        const updated = await updateJourneyEventAsRead(existing, {
          category: category ?? undefined,
          eventType,
          severity: severity ?? undefined,
          description: description ?? undefined,
          ...(timestamp ? { timestamp: eventTime } : {}),
          ...explained?.data
        })
        if (!updated) continue
        await refreshFuelingAfterSymptom(userId, [existing, updated])

        return {
          message: 'Successfully updated wellness event.',
          event: {
            id: updated.id,
            category: updated.category,
            kind: journeyEventKind(updated),
            severity: updated.severity,
            timestamp: updated.timestamp
          },
          ...(explained && { analysis: explained.analysis, remediation: explained.remediation })
        }
      }

      return eventChangedMeanwhile()
    }
  }),

  delete_wellness_event: tool({
    description:
      'Delete a wellness event. Use this if the user says "Remove that note" or "I didn\'t mean to log that".',
    inputSchema: z.object({
      id: z.string().describe('The UUID of the event to delete')
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ id }, options) => {
      const existing = await prisma.athleteJourneyEvent.findUnique({
        where: { id, userId }
      })

      if (!existing) {
        return refuseWrite({ error: 'Event not found or unauthorized.' })
      }

      const refusal = refuseIfChanged(options, existing)
      if (refusal) return refusal
      if (!(await deleteJourneyEventAsRead(existing))) return eventChangedMeanwhile()
      await refreshFuelingAfterSymptom(userId, [existing])

      return { message: 'Successfully deleted wellness event.' }
    }
  })
})
