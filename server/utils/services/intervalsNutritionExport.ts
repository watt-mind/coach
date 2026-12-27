import { Prisma, type Integration } from '@prisma/client'
import { prisma } from '../db'
import { formatDateUTC, getUserLocalDate, getUserTimezone } from '../date'
import { IntegrationAuthError } from '../integration-errors'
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
async function exportForUser(integration: Integration): Promise<{ sent: number; failed: number }> {
  const { userId, externalUserId: athleteId } = integration
  const today = getUserLocalDate(await getUserTimezone(userId))
  const range = { gte: new Date(today.getTime() - EXPORT_DAYS * DAY_MS), lte: today }

  const [days, exports] = await Promise.all([
    prisma.nutrition.findMany({
      where: { userId, date: range },
      select: { date: true, calories: true, carbs: true, protein: true, fat: true }
    }),
    // After a change to another Intervals.icu account, nothing has been sent there yet.
    prisma.intervalsNutritionExport.findMany({ where: { userId, athleteId, date: range } })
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
    .filter(
      ({ logged, previous }) =>
        (previous && !previous.logged) || !sameValues(logged, readValues(previous?.logged))
    )
  if (changed.length === 0) return { sent: 0, failed: 0 }

  const records = await fetchIntervalsWellness(
    integration,
    new Date(changed[0]!.date),
    new Date(changed.at(-1)!.date)
  )
  const recordByDate = new Map(records.map((record) => [record.id, record]))

  const save = (date: string, state: { logged: Values | null; sent: Values; pending: Values }) => {
    const data = { athleteId, ...state, logged: state.logged ?? Prisma.DbNull }
    return prisma.intervalsNutritionExport.upsert({
      where: { userId_date: { userId, date: new Date(date) } },
      create: { userId, date: new Date(date), ...data },
      update: data
    })
  }

  const result = { sent: 0, failed: 0 }
  for (const { date, logged, previous } of changed) {
    const record = recordByDate.get(date)
    // A locked day is tried again until it is unlocked.
    if (record?.locked) continue

    const current = readValues(record)
    const sent = readValues(previous?.sent)
    const pending = readValues(previous?.pending)
    const isForeign = FIELDS.some(
      (field) =>
        current[field] !== undefined &&
        !sameNumber(current[field], sent[field]) &&
        !sameNumber(current[field], pending[field])
    )

    try {
      if (isForeign) {
        await save(date, { logged, sent, pending })
        continue
      }

      const update: Values = {}
      for (const field of FIELDS) {
        if (!sameNumber(logged[field], current[field])) update[field] = logged[field] ?? CLEAR
      }
      if (Object.keys(update).length === 0) {
        await save(date, { logged, sent: current, pending: {} })
        continue
      }

      // Saved first, so that the values are known as ours if the run stops after sending them.
      await save(date, { logged: null, sent: current, pending: logged })
      const answer = readValues(await updateIntervalsWellness(integration, date, update))
      // Another source may have added or changed a value since the record was read.
      const confirmed: Values = {}
      for (const field of FIELDS) {
        confirmed[field] = update[field] !== undefined ? answer[field] : current[field]
      }
      if (!sameValues(confirmed, logged)) {
        console.warn('[Intervals nutrition] Intervals.icu did not take over every value:', {
          integrationId: integration.id,
          fields: FIELDS.filter((field) => !sameNumber(confirmed[field], logged[field]))
        })
      }
      // An answer that lacks a sent value, or still has the value from before, confirms nothing.
      const isUnconfirmed = FIELDS.some((field) => {
        const value = update[field]
        if (value === undefined) return false
        const unchanged = current[field] !== undefined && sameNumber(answer[field], current[field])
        if (value === CLEAR) return unchanged
        if (answer[field] === undefined) return true
        // A smaller difference can be the old value being the new one, stored with less precision.
        return unchanged && Math.abs(value - current[field]!) >= 1
      })
      if (isUnconfirmed) {
        await save(date, { logged: null, sent: confirmed, pending: logged })
        result.failed++
        continue
      }
      await save(date, { logged, sent: confirmed, pending: {} })
      result.sent++
    } catch (error) {
      if (error instanceof IntegrationAuthError) throw error
      result.failed++
      logFailure(integration, error)
    }
  }
  return result
}

function logFailure(integration: Integration, error: unknown) {
  console.error('[Intervals nutrition] Could not send logged nutrition:', {
    integrationId: integration.id,
    error: error instanceof Error ? error.message : String(error)
  })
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
      const result = await exportForUser(integration)
      days += result.sent
      if (result.failed > 0) failed++
    } catch (error) {
      failed++
      logFailure(integration, error)
    }
  }
  return { athletes: integrations.length, days, failed }
}
