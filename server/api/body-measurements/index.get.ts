import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { isLaterMeasurement } from '../../utils/recorded-measurements'
import { getUserTimezone } from '../../utils/date'
import { bodyMeasurementRepository } from '../../utils/repositories/bodyMeasurementRepository'

const querySchema = z.object({
  metricKey: z.string().optional(),
  historyMetricKey: z.string().optional(),
  includeLatest: z.enum(['true', 'false']).optional(),
  historySource: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  limit: z.coerce.number().int().positive().max(500).default(250),
  cursorRecordedAt: z.string().optional(),
  cursorId: z.string().optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:read'])
  const query = querySchema.parse(getQuery(event))

  const startDate = query.from ? new Date(query.from) : undefined
  const endDate = query.to ? new Date(query.to) : undefined
  const cursorRecordedAt = query.cursorRecordedAt ? new Date(query.cursorRecordedAt) : undefined

  if (cursorRecordedAt && Number.isNaN(cursorRecordedAt.getTime())) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid cursorRecordedAt'
    })
  }

  function normalizeSourceKey(source: string) {
    if (source === 'profile_manual' || source === 'profile_locked') return 'profile'
    if (source === 'manual_measurement' || source === 'manual' || source === 'manual_edit')
      return 'manual'
    if (source.startsWith('oauth:')) return 'oauth'
    return source
  }

  const [pagedItems, latestCandidates] = await Promise.all([
    bodyMeasurementRepository.listForUser(user.id, {
      metricKey: query.metricKey ?? query.historyMetricKey,
      source: query.historySource,
      startDate,
      endDate,
      limit: query.limit + 1,
      cursorRecordedAt,
      cursorId: query.cursorId
    }),
    query.includeLatest === 'false'
      ? []
      : bodyMeasurementRepository.latestPerSource(user.id, {
          metricKey: query.metricKey,
          startDate,
          endDate
        })
  ])

  const timezone = await getUserTimezone(user.id)
  const hasMore = pagedItems.length > query.limit
  const items = hasMore ? pagedItems.slice(0, query.limit) : pagedItems
  const latestByMetric = new Map<string, (typeof items)[number]>()
  const latestByMetricSource = new Map<string, Map<string, (typeof items)[number]>>()

  for (const item of latestCandidates) {
    const latest = latestByMetric.get(item.metricKey)
    if (!latest || isLaterMeasurement(item, latest, timezone)) {
      latestByMetric.set(item.metricKey, item)
    }

    const sourceKey = normalizeSourceKey(item.source)
    const sourceMap = latestByMetricSource.get(item.metricKey) || new Map()
    const latestOfSource = sourceMap.get(sourceKey)
    if (!latestOfSource || isLaterMeasurement(item, latestOfSource, timezone)) {
      sourceMap.set(sourceKey, item)
      latestByMetricSource.set(item.metricKey, sourceMap)
    }
  }

  const lastItem = items.at(-1)

  return {
    items,
    latestByMetric: Object.fromEntries(latestByMetric.entries()),
    latestByMetricSource: Object.fromEntries(
      [...latestByMetricSource.entries()].map(([metricKey, sourceMap]) => [
        metricKey,
        Object.fromEntries(sourceMap.entries())
      ])
    ),
    pageInfo: {
      hasMore,
      nextCursor:
        hasMore && lastItem
          ? {
              recordedAt: lastItem.recordedAt.toISOString(),
              id: lastItem.id
            }
          : null
    }
  }
})
