import { tool } from 'ai'
import { z } from 'zod/v3'
import {
  adjustCalendarDate,
  resolveRelativeDateReference,
  buildInvalidCalendarDateResult,
  formatDateUTC,
  getUserLocalDate,
  parseCalendarDate
} from '../date'
import { resolveWeekReference } from './week-range'

export const temporalTools = (_userId: string, timezone: string, messageSentAt?: Date) => ({
  resolve_temporal_reference: tool({
    description:
      'Resolve relative date phrases and simple date arithmetic into a mathematically valid calendar date. A week or weekend gives `start_date` and `end_date` instead of `resolved_date`. Use this before any date-sensitive write when the user said things like "yesterday", "last night", "day before yesterday", "next Monday", or when you need to add/subtract days from a known YYYY-MM-DD date.',
    inputSchema: z.object({
      reference: z
        .string()
        .optional()
        .describe(
          'Relative phrase like "yesterday", "last night", "day before yesterday", "next Monday", "this week", "next two weeks" or "this weekend". Always in English: translate it first.'
        ),
      base_date: z
        .string()
        .optional()
        .describe(
          'Optional base date in YYYY-MM-DD. Defaults to the local date on which the user sent the message.'
        ),
      offset_days: z
        .number()
        .int()
        .optional()
        .describe('Days to add after resolving reference, or to base_date without a phrase.')
    }),
    execute: async ({ reference, base_date, offset_days }) => {
      // The answer can be written after midnight, or much later when it is tried again.
      const sentOn = () => formatDateUTC(getUserLocalDate(timezone, messageSentAt), 'yyyy-MM-dd')
      if (!reference && offset_days === undefined) {
        return {
          success: false,
          error_code: 'MISSING_TEMPORAL_INPUT',
          error: 'Provide either a reference phrase or offset_days.'
        }
      }

      if (reference) {
        const base = parseCalendarDate(base_date?.trim() || sentOn())
        const range = base && resolveWeekReference(reference, formatDateUTC(base))
        if (range) {
          const shift = (day: string) => {
            const shifted = adjustCalendarDate(day, offset_days ?? 0)
            return shifted.success ? shifted.resolvedDateString : day
          }
          return {
            success: true,
            reference,
            ...(offset_days !== undefined && { offset_days }),
            base_date: formatDateUTC(base),
            start_date: shift(range.start),
            end_date: shift(range.end),
            timezone,
            explanation: `Resolved "${reference}" relative to ${formatDateUTC(base)}. Weeks run from Monday to Sunday.`
          }
        }

        const resolved = resolveRelativeDateReference(
          reference,
          timezone,
          base_date?.trim() ? base_date : sentOn()
        )
        if (!resolved.success) {
          if (resolved.error_code === 'INVALID_BASE_DATE' && base_date) {
            return buildInvalidCalendarDateResult('base_date', base_date, {
              reference,
              base_date,
              offset_days
            })
          }

          return {
            success: false,
            error_code: resolved.error_code,
            error: resolved.error
          }
        }

        // "This Monday" is the one of this week, but it can also be said of the one to come.
        const next =
          !offset_days && /^\s*this\s/i.test(reference) && resolved.resolvedDate < resolved.baseDate
        const upcoming = next && adjustCalendarDate(resolved.resolvedDateString, 7)

        const shifted = adjustCalendarDate(resolved.resolvedDateString, offset_days ?? 0)
        if (!shifted.success)
          return buildInvalidCalendarDateResult('base_date', resolved.resolvedDateString)
        return {
          success: true,
          reference,
          ...(offset_days !== undefined && { offset_days }),
          base_date: resolved.baseDateString,
          resolved_date: shifted.resolvedDateString,
          timezone,
          assumed_time_of_day: resolved.assumedTimeOfDay,
          explanation: offset_days
            ? `Applied ${offset_days} day(s) to ${resolved.resolvedDateString} and got ${shifted.resolvedDateString}.`
            : `Resolved "${reference}" relative to ${resolved.baseDateString}.`,
          ...(upcoming &&
            upcoming.success && {
              next_date: upcoming.resolvedDateString,
              note: `${resolved.resolvedDateString} is over. If the user means a day to come, such as for a plan, use next_date.`
            })
        }
      }

      const baseDate = base_date || sentOn()
      const adjusted = adjustCalendarDate(baseDate, offset_days || 0)
      if (!adjusted.success) {
        return buildInvalidCalendarDateResult('base_date', baseDate, {
          reference,
          base_date,
          offset_days
        })
      }

      return {
        success: true,
        base_date: adjusted.baseDateString,
        resolved_date: adjusted.resolvedDateString,
        offset_days: offset_days || 0,
        timezone,
        explanation: `Applied ${offset_days || 0} day(s) to ${adjusted.baseDateString}.`
      }
    }
  })
})
