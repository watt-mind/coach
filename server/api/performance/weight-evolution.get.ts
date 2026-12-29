import { shiftCalendarMonth } from '../../../shared/calendar-month'
import { LBS_TO_KG } from '../../utils/number'
import { defineEventHandler, getQuery } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { wellnessRepository } from '../../utils/repositories/wellnessRepository'
import {
  formatUserDate,
  getStartOfLocalDateUTC,
  getUserLocalDate,
  getUserTimezone
} from '../../utils/date'
import { isLaterMeasurement, measurementCutoffs } from '../../utils/recorded-measurements'
import { bodyMeasurementRepository } from '../../utils/repositories/bodyMeasurementRepository'
import { bodyMetricResolver, normalizeSourceKey } from '../../utils/services/bodyMetricResolver'

defineRouteMeta({
  openAPI: {
    tags: ['Performance'],
    summary: 'Get weight evolution',
    description: 'Returns the history of weight changes from body measurements and wellness logs.',
    inputSchema: [
      {
        name: 'months',
        in: 'query',
        schema: { type: 'integer', default: 12 }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                data: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      date: { type: 'string', format: 'date-time' },
                      weight: { type: 'number' }
                    }
                  }
                },
                summary: {
                  type: 'object',
                  properties: {
                    current: { type: 'number', nullable: true },
                    starting: { type: 'number', nullable: true },
                    min: { type: 'number', nullable: true },
                    max: { type: 'number', nullable: true },
                    change: { type: 'number' },
                    unit: { type: 'string' }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

const toDayKey = (date: Date) => date.toISOString().slice(0, 10)

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['performance:read'])

  const query = getQuery(event)
  const months = query.months === '730' ? 120 : parseInt(query.months as string) || 12

  const timezone = (user as any).timezone || (await getUserTimezone(user.id))
  const endDate = getUserLocalDate(timezone)
  const fullHistory = query.months === '3650' || query.months === 'ALL'
  const startDate = fullHistory ? new Date(0) : shiftCalendarMonth(endDate, -months)

  // Wellness entries hold a calendar day at UTC midnight; the others were measured at a time.
  const entryDay = (entry: { recordedAt: Date; sourceRefType: string | null }) =>
    entry.sourceRefType === 'wellness'
      ? toDayKey(entry.recordedAt)
      : formatUserDate(entry.recordedAt, timezone, 'yyyy-MM-dd')
  const firstRecordedAt = new Date(
    Math.min(startDate.getTime(), getStartOfLocalDateUTC(timezone, toDayKey(startDate)).getTime())
  )

  // recordedAt is a timestamp: allow all of the local day, and anything recorded up to now.
  const { instant, tomorrow } = measurementCutoffs(timezone)
  const latestRecordedAt = Math.max(tomorrow.getTime() - 1, instant.getTime())

  // Body measurements carry the user's corrections and deletions, so they lead the history.
  // Deleted ones are loaded too: they still shadow the Wellness row they came from.
  const [effectiveWeight, entries, wellnessHistory, measuredWellness] = await Promise.all([
    bodyMetricResolver.resolveEffectiveWeight(user.id, {
      weight: user.weight,
      weightSourceMode: (user as any).weightSourceMode,
      weightUnits: user.weightUnits
    }),
    bodyMeasurementRepository.listForUser(user.id, {
      metricKey: 'weight',
      startDate: firstRecordedAt,
      endDate: new Date(latestRecordedAt),
      includeDeleted: true,
      orderBy: [{ recordedAt: 'desc' }, { createdAt: 'desc' }]
    }),
    wellnessRepository.getForUser(user.id, {
      startDate,
      endDate,
      where: {
        weight: {
          gt: 0
        }
      },
      select: {
        id: true,
        date: true,
        weight: true
      },
      orderBy: {
        date: 'asc'
      }
    }),
    // Of any day: a corrected date may have moved the measurement out of the range.
    prisma.bodyMeasurementEntry.findMany({
      where: { userId: user.id, metricKey: 'weight', sourceRefType: 'wellness' },
      select: { sourceRefId: true }
    })
  ])

  const isPreferred = (source: string) =>
    normalizeSourceKey(source) === effectiveWeight.preferredSource

  // One entry per day of the athlete: the newest from the preferred source, otherwise the newest.
  const firstDay = toDayKey(startDate)
  const lastDay = toDayKey(endDate)
  const entryByDay = new Map<string, (typeof entries)[number]>()
  for (const entry of entries) {
    if (entry.isDeleted || entry.isDuplicate || entry.value <= 0) continue
    // A wellness day ahead of the athlete's today has not started for them.
    const day = entryDay(entry)
    if (day < firstDay || day > lastDay) continue
    // Today's wellness reading is a day, but a timed weighing later today is still ahead.
    if (day === lastDay && entry.sourceRefType !== 'wellness' && entry.recordedAt > instant)
      continue
    const chosen = entryByDay.get(day)
    const isBetter =
      !chosen ||
      (isPreferred(entry.source) === isPreferred(chosen.source)
        ? isLaterMeasurement(entry, chosen, timezone)
        : isPreferred(entry.source))
    if (isBetter) {
      entryByDay.set(day, entry)
    }
  }

  const measuredWellnessIds = new Set(measuredWellness.map((e) => e.sourceRefId))

  // Format data points
  const data = [
    ...wellnessHistory
      .filter((row) => !measuredWellnessIds.has(row.id) && !entryByDay.has(toDayKey(row.date)))
      .map((row) => ({ date: row.date, weight: row.weight! })),
    ...[...entryByDay].map(([day, entry]) => ({
      date: new Date(`${day}T00:00:00.000Z`),
      weight: entry.value
    }))
  ].sort((a, b) => a.date.getTime() - b.date.getTime())

  // The profile weight has no timestamp, so it is shown as today's value. Measured weights
  // already appear on the day they were recorded.
  if (effectiveWeight.source.type === 'profile' && effectiveWeight.value) {
    const lastEntry = data[data.length - 1]
    const today = getUserLocalDate(timezone)

    // Check if we already have an entry for today
    const hasEntryForToday = lastEntry ? toDayKey(lastEntry.date) >= toDayKey(today) : false

    // If no history, or last entry is old/different (and not today), append current state
    if (!lastEntry || (lastEntry.weight !== effectiveWeight.value && !hasEntryForToday)) {
      data.push({
        date: today,
        weight: effectiveWeight.value
      })
    }
  }

  // Calculate stats
  const lastEntry = data.length > 0 ? data[data.length - 1] : null
  const currentWeight = effectiveWeight.value || (lastEntry ? lastEntry.weight : null)

  const firstEntry = data.length > 0 ? data[0] : null
  const startingWeight = firstEntry ? firstEntry.weight : null

  const minWeight = data.length > 0 ? Math.min(...data.map((d) => d.weight)) : null
  const maxWeight = data.length > 0 ? Math.max(...data.map((d) => d.weight)) : null

  const change = startingWeight && currentWeight ? currentWeight - startingWeight : 0

  // The points stay in kilograms, which the chart converts; the summary is in the named unit.
  const factor = user.weightUnits === 'Pounds' ? 1 / LBS_TO_KG : 1
  const inUnit = (kg: number | null) =>
    kg === null || factor === 1 ? kg : Math.round(kg * factor * 10) / 10

  return {
    data,
    summary: {
      current: inUnit(currentWeight),
      starting: inUnit(startingWeight),
      min: inUnit(minWeight),
      max: inUnit(maxWeight),
      change: Math.round(change * factor * 10) / 10,
      unit: user.weightUnits || 'kg'
    }
  }
})
