import { requireAuth } from '../../utils/auth-guard'
import { coveredDays } from '../../utils/report-period'

defineRouteMeta({
  openAPI: {
    tags: ['Reports'],
    summary: 'List reports',
    description: 'Returns a list of reports for the authenticated user.',
    inputSchema: [
      {
        name: 'limit',
        in: 'query',
        description: 'Maximum number of reports to return',
        schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 }
      },
      {
        name: 'offset',
        in: 'query',
        description: 'Number of reports to skip',
        schema: { type: 'integer', default: 0, minimum: 0 }
      },
      {
        name: 'type',
        in: 'query',
        description: 'Filter by report type',
        schema: { type: 'string' }
      },
      {
        name: 'beforeDate',
        in: 'query',
        description: 'Filter reports created on or before this date',
        schema: { type: 'string', format: 'date-time' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  type: { type: 'string' },
                  status: { type: 'string' },
                  createdAt: { type: 'string', format: 'date-time' },
                  updatedAt: { type: 'string', format: 'date-time' },
                  dateRangeStart: { type: 'string', format: 'date-time' },
                  dateRangeEnd: { type: 'string', format: 'date-time' },
                  coveredFrom: { type: 'string', format: 'date-time' },
                  coveredTo: { type: 'string', format: 'date-time' },
                  modelVersion: { type: 'string', nullable: true },
                  analysisJson: { type: 'object', nullable: true }
                }
              }
            }
          }
        }
      },
      400: { description: 'Invalid pagination' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:read'])

  const query = getQuery(event)
  const limit = Number(query.limit ?? 20)
  const offset = Number(query.offset ?? 0)
  if (
    (query.limit !== undefined &&
      (typeof query.limit !== 'string' || !/^\d+$/.test(query.limit))) ||
    (query.offset !== undefined &&
      (typeof query.offset !== 'string' || !/^\d+$/.test(query.offset))) ||
    limit < 1 ||
    limit > 100 ||
    offset > 2147483647
  ) {
    throw createError({ statusCode: 400, message: 'Invalid report pagination' })
  }
  const type = query.type as string | undefined
  const beforeDate = query.beforeDate as string | undefined

  const where: any = {
    userId: user.id
  }

  if (type) {
    where.type = type
  }

  // If beforeDate is provided, find profiles created on or before that date
  if (beforeDate) {
    where.createdAt = {
      lte: new Date(beforeDate)
    }
  }

  const reports = await prisma.report.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: offset,
    take: limit,
    select: {
      id: true,
      type: true,
      templateId: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      dateRangeStart: true,
      dateRangeEnd: true,
      modelVersion: true,
      nutrition: { select: { nutrition: { select: { date: true } } } },
      // The athlete profile requests one historical report and renders its full analysis.
      analysisJson: type === 'ATHLETE_PROFILE' && limit === 1
    }
  })

  const reportIds = reports.map((r) => r.id)
  // Only this value, since the analyses of a page are large
  const zones = reportIds.length
    ? await prisma.$queryRaw<{ id: string; timezone: string | null }[]>`
        SELECT "id", "analysisJson"->>'timezone' AS "timezone"
        FROM "Report" WHERE "id" = ANY(${reportIds})`
    : []
  const zoneOf = new Map(zones.map(({ id, timezone }) => [id, timezone]))

  // Fetch LLM usage for these reports
  const llmUsages = await prisma.llmUsage.findMany({
    where: {
      entityId: { in: reportIds },
      entityType: 'Report',
      success: true
    },
    // The map below keeps the last row of an entry, so the newest one.
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      entityId: true,
      feedback: true,
      feedbackText: true
    }
  })

  // Create a map for faster lookup
  const usageMap = new Map(llmUsages.map((u) => [u.entityId, u]))

  // Attach usage data to reports
  return reports.map(({ nutrition, ...report }) => {
    const usage = usageMap.get(report.id)
    return {
      ...report,
      ...coveredDays(report, nutrition, zoneOf.get(report.id)),
      llmUsageId: usage?.id,
      feedback: usage?.feedback,
      feedbackText: usage?.feedbackText
    }
  })
})
