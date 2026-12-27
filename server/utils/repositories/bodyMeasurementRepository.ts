import { Prisma, type BodyMeasurementEntry } from '@prisma/client'
import { prisma } from '../db'
import { getUserTimezone } from '../date'
import { ATHLETE_SOURCES, isAthleteWrite } from '../wellness-edits'
import {
  buildSourceWhereFilter,
  isLaterMeasurement,
  measurementCutoffs,
  recordedByNow
} from '../recorded-measurements'

export const bodyMeasurementRepository = {
  async listForUser(
    userId: string,
    options: {
      metricKey?: string
      source?: string
      startDate?: Date
      endDate?: Date
      limit?: number
      skip?: number
      cursorRecordedAt?: Date
      cursorId?: string
      includeDeleted?: boolean
      orderBy?:
        | Prisma.BodyMeasurementEntryOrderByWithRelationInput
        | Prisma.BodyMeasurementEntryOrderByWithRelationInput[]
    } = {}
  ) {
    return prisma.bodyMeasurementEntry.findMany({
      where: {
        userId,
        metricKey: options.metricKey,
        source: options.source ? buildSourceWhereFilter(options.source) : undefined,
        isDeleted: options.includeDeleted ? undefined : false,
        ...(options.cursorRecordedAt
          ? {
              OR: options.cursorId
                ? [
                    {
                      recordedAt: {
                        lt: options.cursorRecordedAt
                      }
                    },
                    {
                      recordedAt: options.cursorRecordedAt,
                      id: {
                        lt: options.cursorId
                      }
                    }
                  ]
                : [
                    {
                      recordedAt: {
                        lt: options.cursorRecordedAt
                      }
                    }
                  ]
            }
          : {}),
        recordedAt: {
          gte: options.startDate,
          lte: options.endDate
        }
      },
      take: options.limit,
      skip: options.skip,
      orderBy: options.orderBy || [{ recordedAt: 'desc' }, { id: 'desc' }]
    })
  },

  async latestPerSource(
    userId: string,
    { metricKey, startDate, endDate }: { metricKey?: string; startDate?: Date; endDate?: Date }
  ) {
    const { instant, tomorrow } = measurementCutoffs(await getUserTimezone(userId))
    const isDay = Prisma.sql`("sourceRefType" IS NOT DISTINCT FROM 'wellness')`
    // The newest record of a day and the newest one with a time: only the athlete's day decides
    // between them. Newest first, so that the first of several aliases of a source wins a tie.
    return prisma.$queryRaw<BodyMeasurementEntry[]>(Prisma.sql`
      SELECT * FROM (
        SELECT DISTINCT ON ("metricKey", "source", ${isDay}) *
        FROM "BodyMeasurementEntry"
        WHERE "userId" = ${userId} AND NOT "isDeleted"
          AND CASE WHEN ${isDay} THEN "recordedAt" < ${tomorrow} ELSE "recordedAt" <= ${instant} END
          ${metricKey !== undefined ? Prisma.sql`AND "metricKey" = ${metricKey}` : Prisma.empty}
          ${startDate ? Prisma.sql`AND "recordedAt" >= ${startDate}` : Prisma.empty}
          ${endDate ? Prisma.sql`AND "recordedAt" <= ${endDate}` : Prisma.empty}
        ORDER BY "metricKey", "source", ${isDay}, "recordedAt" DESC, id DESC
      ) latest ORDER BY "metricKey", "recordedAt" DESC, id DESC
    `)
  },

  async getLatestForMetric(
    userId: string,
    metricKey: string,
    where: Prisma.BodyMeasurementEntryWhereInput = {}
  ) {
    const timezone = await getUserTimezone(userId)
    const findLatest = (kind: Prisma.BodyMeasurementEntryWhereInput = {}) =>
      prisma.bodyMeasurementEntry.findFirst({
        where: {
          userId,
          metricKey,
          isDeleted: false,
          ...where,
          ...recordedByNow(timezone),
          AND: [kind]
        },
        orderBy: { recordedAt: 'desc' }
      })

    const latest = await findLatest()
    if (!latest) return latest
    // The newest timestamp is not always the newest day, so the other kind competes
    const rival = await findLatest(
      latest.sourceRefType === 'wellness'
        ? { OR: [{ sourceRefType: null }, { sourceRefType: { not: 'wellness' } }] }
        : { sourceRefType: 'wellness' }
    )
    const newest = rival && isLaterMeasurement(rival, latest, timezone) ? rival : latest
    if (newest.sourceRefType !== 'wellness' || isAthleteWrite(newest.source)) return newest
    // A weight entered over a synced one has its own record of the same day
    const entered = await findLatest({
      sourceRefType: 'wellness',
      recordedAt: newest.recordedAt,
      source: { in: ATHLETE_SOURCES }
    })
    return entered ?? newest
  },

  async getLatestByMetricKeys(userId: string, metricKeys: string[]) {
    if (metricKeys.length === 0) return new Map()
    const entries = await prisma.bodyMeasurementEntry.findMany({
      where: {
        userId,
        metricKey: { in: metricKeys },
        isDeleted: false,
        ...recordedByNow(await getUserTimezone(userId))
      },
      distinct: ['metricKey'],
      orderBy: [{ metricKey: 'asc' }, { recordedAt: 'desc' }]
    })

    return new Map(entries.map((entry) => [entry.metricKey, entry]))
  },

  async getByIdForUser(id: string, userId: string) {
    return prisma.bodyMeasurementEntry.findFirst({
      where: {
        id,
        userId
      }
    })
  }
}
