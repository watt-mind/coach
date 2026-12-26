import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import {
  applyMeasurementCorrections,
  getMeasurementsOnOtherDays,
  USER_EDITED_KEY
} from '../services/bodyMeasurementService'
import { getReadinessHistories, getReadinessScales } from '../readiness-scale'
import { readinessPercent } from '../../../shared/readiness'

const DAY_MS = 24 * 60 * 60 * 1000

/** Wider than any athlete's calendar; the query itself sets the exact range. */
function aroundRange(timeRange: { startDate: Date; endDate: Date }) {
  return {
    gte: new Date(timeRange.startDate.getTime() - 2 * DAY_MS),
    lte: new Date(timeRange.endDate.getTime() + 2 * DAY_MS)
  }
}

/** Values by wellness ID as one query parameter, which stays quick for years of days. */
function valueById(values: Record<string, number | null>) {
  return Prisma.sql`${JSON.stringify(values)}::jsonb`
}

/**
 * The weight as the athlete left it in Measurements. Only the days of a correction are read. Older
 * records hold 0 for "no weight".
 */
async function correctedWeightSql(
  userIds: string[],
  timeRange: { startDate: Date; endDate: Date }
) {
  const overrides: Record<string, number | null> = {}
  const allCorrections = await prisma.bodyMeasurementEntry.findMany({
    where: {
      userId: { in: userIds },
      sourceRefType: 'wellness',
      metricKey: 'weight',
      OR: [{ isDeleted: true }, { customMetrics: { path: [USER_EDITED_KEY], equals: true } }]
    },
    select: { userId: true, sourceRefId: true, recordedAt: true, isDeleted: true }
  })
  for (const [userId, corrections] of Map.groupBy(allCorrections, (entry) => entry.userId)) {
    const rows = await prisma.wellness.findMany({
      where: {
        userId,
        date: aroundRange(timeRange),
        OR: [
          { id: { in: corrections.flatMap((entry) => entry.sourceRefId ?? []) } },
          // A measurement that was moved here from another day
          {
            date: {
              in: corrections
                .filter((entry) => !entry.isDeleted)
                .map((entry) => new Date(entry.recordedAt.toISOString().slice(0, 10)))
            }
          }
        ]
      },
      select: { id: true, date: true, weight: true }
    })
    const corrected = await applyMeasurementCorrections(userId, rows)
    corrected.forEach((row, index) => {
      if (row.weight !== rows[index]!.weight) overrides[row.id] = row.weight
    })
  }
  if (Object.keys(overrides).length === 0) return Prisma.sql`NULLIF("weight", 0)`

  const byId = valueById(overrides)
  return Prisma.sql`NULLIF(CASE WHEN jsonb_exists(${byId}, "id") THEN (${byId} ->> "id")::double precision ELSE "weight" END, 0)`
}

/** Readiness in percent; a small stored value can be out of 10 or out of 100. */
async function readinessPercentSql(
  userIds: string[],
  timeRange: { startDate: Date; endDate: Date }
) {
  const rows = await prisma.wellness.findMany({
    where: { userId: { in: userIds }, date: aroundRange(timeRange), readiness: { not: null } },
    select: { id: true, userId: true, readiness: true, lastSource: true }
  })
  const [histories, scales] = await Promise.all([
    getReadinessHistories(rows),
    getReadinessScales(userIds)
  ])
  const percents = Object.fromEntries(
    rows.map((row) => [
      row.id,
      readinessPercent(row.readiness!, {
        lastSource: row.lastSource,
        history: histories.get(row.id),
        readinessScale: scales.get(row.userId)
      })
    ])
  )
  return Prisma.sql`(${valueById(percents)} ->> "id")::double precision`
}

/** The wellness fields that a chart can't take from their column as it is. */
export async function wellnessFieldSql(
  userIds: string[],
  timeRange: { startDate: Date; endDate: Date },
  fields: string[]
): Promise<Record<string, Prisma.Sql>> {
  const [weight, readiness] = await Promise.all([
    fields.includes('weight') ? correctedWeightSql(userIds, timeRange) : null,
    fields.includes('readiness') ? readinessPercentSql(userIds, timeRange) : null
  ])
  return { ...(weight && { weight }), ...(readiness && { readiness }) }
}

/** The wellness table, with the weights that were moved to days without a record of their own. */
export async function wellnessTableSql(
  userIds: string[],
  timeRange: { startDate: Date; endDate: Date },
  fields: string[]
): Promise<Prisma.Sql> {
  const { gte: startDate, lte: endDate } = aroundRange(timeRange)
  const days = fields.includes('weight')
    ? await getMeasurementsOnOtherDays(userIds, { startDate, endDate })
    : []
  const rows = days
    .filter((day) => day.weight !== null)
    .map(({ userId, date, weight }) => ({ userId, date: date.toISOString().slice(0, 10), weight }))
  if (rows.length === 0) return Prisma.sql`"Wellness"`
  return Prisma.sql`(SELECT * FROM "Wellness" UNION ALL SELECT * FROM jsonb_populate_recordset(NULL::"Wellness", ${JSON.stringify(rows)}::jsonb)) AS "Wellness"`
}
