import type { Integration, Prisma } from '@prisma/client'
import { prisma } from '../db'
import { formatDateUTC, getUserLocalDate, getUserTimezone } from '../date'
import { fetchIntervalsWellness, updateIntervalsWellness } from '../intervals'

/** Days back from the athlete's today whose log is kept in step with Intervals.icu. */
const EXPORT_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000
/** Intervals.icu clears a number when it receives -1. */
const CLEAR = -1

const FIELDS = ['kcalConsumed', 'carbohydrates', 'protein', 'fatTotal'] as const
type Field = (typeof FIELDS)[number]
type Values = Partial<Record<Field, number>>

function readValues(source: unknown): Values {
  const values: Values = {}
  for (const field of FIELDS) {
    const value = (source as Record<string, unknown> | null | undefined)?.[field]
    if (typeof value === 'number' && value > 0) values[field] = value
  }
  return values
}

/** Intervals.icu may store grams with less precision than it received. */
const sameNumber = (a?: number, b?: number) =>
  a === b || (a !== undefined && b !== undefined && Math.abs(a - b) < 0.1)
const sameValues = (a: Values, b: Values) => FIELDS.every((field) => sameNumber(a[field], b[field]))

function loggedValues(day?: {
  calories: number | null
  carbs: number | null
  protein: number | null
  fat: number | null
}): Values {
  const grams = (value?: number | null) => Math.round((value || 0) * 10) / 10
  return readValues({
    kcalConsumed: Math.round(day?.calories || 0),
    carbohydrates: grams(day?.carbs),
    protein: grams(day?.protein),
    fatTotal: grams(day?.fat)
  })
}

/**
 * Sends the days whose logged totals changed since the last run. A day that holds a calorie or
 * macro value from another source, or that is locked, is left as it is.
 */
async function exportForUser(integration: Integration): Promise<number> {
  const { userId } = integration
  const today = getUserLocalDate(await getUserTimezone(userId))
  const range = { gte: new Date(today.getTime() - EXPORT_DAYS * DAY_MS), lte: today }

  const [days, exports] = await Promise.all([
    prisma.nutrition.findMany({
      where: { userId, date: range },
      select: { date: true, calories: true, carbs: true, protein: true, fat: true }
    }),
    prisma.intervalsNutritionExport.findMany({ where: { userId, date: range } })
  ])
  const dayByDate = new Map(days.map((day) => [formatDateUTC(day.date), day]))
  const exportByDate = new Map(exports.map((entry) => [formatDateUTC(entry.date), entry]))

  const changed = [...new Set([...dayByDate.keys(), ...exportByDate.keys()])]
    .sort()
    .map((date) => ({
      date,
      logged: loggedValues(dayByDate.get(date)),
      previous: exportByDate.get(date)
    }))
    .filter(({ logged, previous }) => !sameValues(logged, readValues(previous?.logged)))
  if (changed.length === 0) return 0

  const records = await fetchIntervalsWellness(
    integration,
    new Date(changed[0]!.date),
    new Date(changed.at(-1)!.date)
  )
  const recordByDate = new Map(records.map((record) => [record.id, record]))

  let sentDays = 0
  for (const { date, logged, previous } of changed) {
    const record = recordByDate.get(date)
    const current = readValues(record)
    const ours = readValues(previous?.sent)
    const isForeign = FIELDS.some(
      (field) =>
        current[field] !== undefined &&
        !sameNumber(current[field], ours[field]) &&
        // Also ours when a run stopped after sending and before saving what it sent.
        !sameNumber(current[field], logged[field])
    )

    let sent: Values = {}
    if (!isForeign && !record?.locked) {
      const update: Values = {}
      for (const field of FIELDS) {
        if (sameNumber(logged[field], current[field])) continue
        update[field] = logged[field] ?? CLEAR
      }
      sent = current
      if (Object.keys(update).length > 0) {
        sent = readValues(await updateIntervalsWellness(integration, date, update))
        sentDays++
      }
    }

    const state = {
      logged: logged as Prisma.InputJsonObject,
      sent: sent as Prisma.InputJsonObject
    }
    await prisma.intervalsNutritionExport.upsert({
      where: { userId_date: { userId, date: new Date(date) } },
      create: { userId, date: new Date(date), ...state },
      update: state
    })
  }
  return sentDays
}

/** Sends logged calories and macros for every athlete who turned it on. */
export async function exportNutritionToIntervals() {
  const integrations = await prisma.integration.findMany({
    where: {
      provider: 'intervals',
      settings: { path: ['exportNutrition'], equals: true },
      user: { deactivatedAt: null },
      // A connection whose last sync failed waits until a sync works again.
      OR: [{ syncStatus: null }, { syncStatus: { not: 'FAILED' } }]
    }
  })

  let days = 0
  let failed = 0
  for (const integration of integrations) {
    try {
      days += await exportForUser(integration)
    } catch (error) {
      failed++
      console.error('[Intervals nutrition] Could not send logged nutrition:', {
        integrationId: integration.id,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return { athletes: integrations.length, days, failed }
}
