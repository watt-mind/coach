import { Prisma, type BodyMeasurementEntry } from '@prisma/client'
import { prisma } from '../db'
import { measurementCutoffs, recordedByNow, buildSourceWhereFilter } from '../recorded-measurements'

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
    const { instant, wellness } = measurementCutoffs()
    // Newest first across source aliases so the first row also wins for each normalized source.
    return prisma.$queryRaw<BodyMeasurementEntry[]>(Prisma.sql`
      SELECT * FROM (
        SELECT DISTINCT ON ("metricKey", "source") *
        FROM "BodyMeasurementEntry"
        WHERE "userId" = ${userId} AND NOT "isDeleted"
          AND ("recordedAt" <= ${instant} OR ("sourceRefType" = 'wellness' AND "recordedAt" <= ${wellness}))
          ${metricKey !== undefined ? Prisma.sql`AND "metricKey" = ${metricKey}` : Prisma.empty}
          ${startDate ? Prisma.sql`AND "recordedAt" >= ${startDate}` : Prisma.empty}
          ${endDate ? Prisma.sql`AND "recordedAt" <= ${endDate}` : Prisma.empty}
        ORDER BY "metricKey", "source", "recordedAt" DESC, id DESC
      ) latest ORDER BY "metricKey", "recordedAt" DESC, id DESC
    `)
  },

  async getLatestForMetric(userId: string, metricKey: string) {
    return prisma.bodyMeasurementEntry.findFirst({
      where: {
        userId,
        metricKey,
        isDeleted: false,
        ...recordedByNow()
      },
      orderBy: { recordedAt: 'desc' }
    })
  },

  async getLatestByMetricKeys(userId: string, metricKeys: string[]) {
    if (metricKeys.length === 0) return new Map()
    const entries = await prisma.bodyMeasurementEntry.findMany({
      where: {
        userId,
        metricKey: { in: metricKeys },
        isDeleted: false,
        ...recordedByNow()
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
