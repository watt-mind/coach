import { athleteEditedFields, recordedSleepHours } from '../wellness-edits'
import type { Wellness } from '@prisma/client'
import { createError } from 'h3'
import type { AiSettings } from '../ai-user-settings'
import type { ChatToolExecutionContext } from '../chat/turns'
import { saveWellnessDay, type WellnessDayValues } from '../services/wellnessDayService'
import { refuseWrite } from './write-refusal'
import { tool } from 'ai'
import { parseToolDateRange } from './date-range'
import { z } from 'zod/v3'
import { prisma } from '../../utils/db'
import {
  getStartOfDayUTC,
  getEndOfDayUTC,
  getUserLocalDate,
  parseCalendarDate,
  formatUserDate,
  formatDateUTC,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC
} from '../../utils/date'
import { formatReadiness } from '../../../shared/readiness'
import { getReadinessScale } from '../readiness-scale'

/** The stored field of each value that the chat saves for a day. */
const DAILY_WELLNESS_FIELDS = {
  sleep_hours: 'sleepHours',
  sleep_quality: 'sleepQuality',
  resting_hr: 'restingHr',
  hrv: 'hrv',
  mood: 'mood',
  motivation: 'motivation',
  fatigue: 'fatigue',
  soreness: 'soreness',
  stress: 'stress'
} as const

type DailyWellnessInput = { date?: string } & Partial<
  Record<keyof typeof DAILY_WELLNESS_FIELDS, number>
>

const givenWellness = (input: DailyWellnessInput) =>
  Object.entries(DAILY_WELLNESS_FIELDS).flatMap(([key, field]) => {
    const value = input?.[key as keyof typeof DAILY_WELLNESS_FIELDS]
    return value === undefined ? [] : [{ key, field, value }]
  })

export async function readWellnessDay(userId: string, input: DailyWellnessInput) {
  const date = parseCalendarDate(String(input.date))
  return date && prisma.wellness.findUnique({ where: { userId_date: { userId, date } } })
}

/**
 * What an approved change of a day would replace of the athlete's own values. The value of a device
 * is left out, since a sync can bring a new one while the approval waits.
 */
export function describeReplacedWellness(input: DailyWellnessInput, stored: Wellness | null) {
  if (!parseCalendarDate(String(input.date))) return undefined
  const edited = athleteEditedFields(stored?.history, stored)
  return givenWellness(input).map(({ field }) => [
    field,
    edited.has(field) ? (stored?.[field] ?? null) : null
  ])
}

function refuseDailyWellness(input: DailyWellnessInput, timezone: string) {
  const day = parseCalendarDate(String(input?.date))
  if (!day) return `"${input?.date}" is not a calendar date. Nothing was saved. Use YYYY-MM-DD.`
  if (day > getUserLocalDate(timezone)) {
    return 'Wellness values cannot be saved for a future day. Nothing was saved.'
  }
  if (givenWellness(input).length === 0) {
    return `No value given. Nothing was saved. Pass at least one of ${Object.keys(DAILY_WELLNESS_FIELDS).join(', ')}.`
  }
  return null
}

const rating = (scale: string) =>
  z.number().int().min(1).max(10).optional().describe(`From 1 to 10: ${scale}`)

export const wellnessTools = (
  userId: string,
  timezone: string,
  aiSettings: Pick<AiSettings, 'aiRequireToolApproval'>
) => ({
  get_wellness_metrics: tool({
    description:
      'Fetch wellness and recovery metrics (HRV, sleep, recovery score, etc.). Use this when user asks about recovery, sleep, or how they are feeling.',
    inputSchema: z.object({
      start_date: z.string().describe('Start date in ISO format (YYYY-MM-DD)'),
      end_date: z
        .string()
        .optional()
        .describe('End date in ISO format (YYYY-MM-DD). If not provided, defaults to start_date')
    }),
    execute: async ({ start_date, end_date }) => {
      const range = parseToolDateRange(start_date, end_date || start_date)
      if ('error' in range) return range.error
      const { start, end } = range

      const wellness = await prisma.wellness.findMany({
        where: {
          userId,
          date: {
            gte: start,
            lte: end
          }
        },
        orderBy: { date: 'desc' },
        select: {
          id: true,
          date: true,
          recoveryScore: true,
          hrv: true,
          restingHr: true,
          sleepHours: true,
          sleepSecs: true,
          sleepScore: true,
          spO2: true,
          readiness: true,
          lastSource: true,
          history: true,
          fatigue: true,
          soreness: true,
          stress: true,
          mood: true,
          motivation: true,
          sleepQuality: true
        }
      })

      if (wellness.length === 0) {
        return { message: 'No wellness data found for the specified date range' }
      }

      const readinessScale = await getReadinessScale(userId)

      return {
        count: wellness.length,
        date_range: {
          start: start_date,
          end: end_date || start_date
        },
        metrics: wellness.map((w) => ({
          date: formatDateUTC(w.date),
          recovery: {
            recovery_score: w.recoveryScore,
            hrv: w.hrv,
            resting_hr: w.restingHr,
            readiness:
              w.readiness == null ? null : formatReadiness(w.readiness, { ...w, readinessScale })
          },
          sleep: {
            hours: recordedSleepHours(w),
            score: w.sleepScore,
            quality: w.sleepQuality,
            spo2: w.spO2
          },
          subjective: {
            fatigue: w.fatigue,
            soreness: w.soreness,
            stress: w.stress,
            mood: w.mood,
            motivation: w.motivation
          }
        }))
      }
    }
  }),

  update_daily_wellness: tool({
    description:
      'Save the wellness values that the athlete reports for a day: sleep, resting heart rate, HRV, and ratings of mood, motivation, fatigue, soreness and stress. Use this when the user says "I slept 7 hours", "my resting heart rate was 48 today" or "my stress is 8 out of 10". A value that the day already has is replaced; values you leave out stay as they are. Pass only values the user gave, and never make up a rating from words such as "tired". Symptoms, illness, injuries and notes belong in record_wellness_event, and body weight in update_user_profile.',
    inputSchema: z
      .object({
        date: z
          .string()
          .optional()
          .describe(
            'Day in ISO format (YYYY-MM-DD). Defaults to today. A night belongs to the day the user woke up.'
          ),
        sleep_hours: z
          .number()
          .optional()
          .describe('Hours slept, such as 7.5 for 7 h 30 min. 0 means the user did not sleep.'),
        sleep_quality: rating('1 is a very poor night, 10 a great one.'),
        resting_hr: z.number().int().optional().describe('Resting heart rate in bpm.'),
        hrv: z
          .number()
          .positive()
          .max(400)
          .optional()
          .describe('Heart rate variability (rMSSD) in ms.'),
        mood: rating('1 is very bad, 10 is great.'),
        motivation: rating('1 is none, 10 is very high.'),
        fatigue: rating('1 is fresh, 10 is extremely tired. Higher is worse.'),
        soreness: rating('1 is none, 10 is extremely sore. Higher is worse.'),
        stress: rating('1 is relaxed, 10 is extremely stressed. Higher is worse.')
      })
      // An approval that is given on a later day still saves the day that was meant.
      .transform((input) => ({
        ...input,
        date: input.date ?? formatDateUTC(getUserLocalDate(timezone))
      })),
    needsApproval: async (input) =>
      !refuseDailyWellness(input, timezone) && aiSettings.aiRequireToolApproval,
    execute: async (input, options) => {
      const { refuseIfChanged } = (options?.context || {}) as Partial<ChatToolExecutionContext>
      const refusal = refuseDailyWellness(input, timezone)
      if (refusal) return refuseWrite({ success: false, error: refusal })

      const given = givenWellness(input)
      try {
        await saveWellnessDay(
          userId,
          parseCalendarDate(input.date)!,
          Object.fromEntries(given.map(({ field, value }) => [field, value])) as WellnessDayValues,
          {
            source: 'manual',
            isAthlete: true,
            assertCurrent:
              refuseIfChanged &&
              ((stored) => {
                const changed = refuseIfChanged(stored)
                if (changed) throw createError({ statusCode: 409, message: changed.error })
              })
          }
        )
      } catch (error: any) {
        if (error?.statusCode === 409) return refuseWrite({ success: false, error: error.message })
        if (error?.statusCode !== 400) throw error
        return refuseWrite({
          success: false,
          error: `${error.message} Nothing was saved. Ask the user for the right value.`
        })
      }
      return {
        success: true,
        message: `Wellness values saved for ${input.date}.`,
        date: input.date,
        values: Object.fromEntries(given.map(({ key, value }) => [key, value]))
      }
    }
  })
})
