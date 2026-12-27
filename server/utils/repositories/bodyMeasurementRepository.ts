import type { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { getUserTimezone } from '../date'
import { isLaterMeasurement, recordedByNow } from '../recorded-measurements'

export const bodyMeasurementRepository = {
  async listForUser(
    userId: string,
    options: {
      metricKey?: string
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
    if (!rival) return latest
    return isLaterMeasurement(rival, latest, timezone) ? rival : latest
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
