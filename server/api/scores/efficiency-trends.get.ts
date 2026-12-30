import { performanceSportTypes } from '../../../shared/sport-family'
import { Prisma } from '@prisma/client'
import { defineEventHandler, getQuery, createError } from 'h3'
import { prisma } from '../../utils/db'
import { getServerSession } from '../../utils/session'
import {
  getEndOfDayUTC,
  getUserTimezone,
  getStartOfYearUTC,
  getStartOfDaysAgoUTC
} from '../../utils/date'
import { parseTagQueryParam } from '../../utils/workout-tags'
import { buildEfficiencyTrendData } from '../../utils/efficiency-trends'
import { isAllTime } from '../../../shared/all-time'

defineRouteMeta({
  openAPI: {
    tags: ['Scores'],
    summary: 'Get efficiency trends',
    description: 'Returns efficiency factor (Power/HR) and decoupling trends.',
    inputSchema: [
      {
        name: 'days',
        in: 'query',
        description: "Number of days including today, 'YTD', or 'all' (also 3650).",
        schema: { type: ['integer', 'string'], default: 90 }
      },
      {
        name: 'sport',
        in: 'query',
        schema: { type: 'string' }
      },
      {
        name: 'tags',
        in: 'query',
        schema: { type: 'string' }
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
                trends: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      date: { type: 'string' },
                      timestamp: { type: 'string', format: 'date-time' },
                      workoutId: { type: 'string', nullable: true },
                      efficiencyFactor: { type: 'number' },
                      decoupling: { type: 'number', nullable: true },
                      normalizedPower: { type: 'number', nullable: true },
                      averageHr: { type: 'number', nullable: true }
                    }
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

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  const user = session?.user as any

  if (!user?.id) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized'
    })
  }

  const userId = user.id
  const query = getQuery(event)

  const now = new Date()
  let startDate: Date
  const sport = query.sport === 'all' ? undefined : (query.sport as string)
  const tags = parseTagQueryParam(query.tags)

  if (isAllTime(query.days)) {
    startDate = new Date(0)
  } else if (query.days === 'YTD') {
    const timezone = await getUserTimezone(userId)
    startDate = getStartOfYearUTC(timezone)
  } else {
    const days = Number(query.days) || 90
    startDate = getStartOfDaysAgoUTC(await getUserTimezone(userId), days - 1)
  }

  // A workout entered without a time sits at noon of its day, also before noon.
  const until = getEndOfDayUTC(await getUserTimezone(userId), now)

  // Extract only the two decoupling keys from rawJson in Postgres instead of pulling full
  // rawJson/aiAnalysisJson blobs for every workout in the range.
  const conditions: Prisma.Sql[] = [
    Prisma.sql`"userId" = ${userId}`,
    Prisma.sql`"isDuplicate" = false`,
    Prisma.sql`"date" >= ${startDate}`,
    Prisma.sql`"date" <= ${until}`,
    Prisma.sql`("averageWatts" > 0 OR "normalizedPower" > 0)`,
    Prisma.sql`"averageHr" > 0`
  ]

  if (sport) {
    conditions.push(Prisma.sql`"type" = ANY(${performanceSportTypes(sport)}::text[])`)
  }
  if (tags.length > 0) {
    conditions.push(Prisma.sql`"tags" && ${tags}::text[]`)
  }

  const rows = await prisma.$queryRaw<
    Array<{
      id: string
      date: Date
      normalizedPower: number | null
      averageWatts: number | null
      averageHr: number | null
      rawDecoupling: unknown
      rawAerobicDecoupling: unknown
    }>
  >(Prisma.sql`
    SELECT
      "id",
      "date",
      "normalizedPower",
      "averageWatts",
      "averageHr",
      CASE WHEN jsonb_typeof("rawJson") = 'object' THEN "rawJson"->'decoupling' ELSE NULL END AS "rawDecoupling",
      CASE WHEN jsonb_typeof("rawJson") = 'object' THEN "rawJson"->'aerobic_decoupling' ELSE NULL END AS "rawAerobicDecoupling"
    FROM "Workout"
    WHERE ${Prisma.join(conditions, ' AND ')}
    ORDER BY "date" ASC
  `)

  const relevantWorkouts = rows.map((row) => ({
    id: row.id,
    date: row.date,
    normalizedPower: row.normalizedPower,
    averageWatts: row.averageWatts,
    averageHr: row.averageHr,
    rawJson:
      row.rawDecoupling != null || row.rawAerobicDecoupling != null
        ? {
            ...(row.rawDecoupling != null ? { decoupling: row.rawDecoupling } : {}),
            ...(row.rawAerobicDecoupling != null
              ? { aerobic_decoupling: row.rawAerobicDecoupling }
              : {})
          }
        : null
  }))

  // Calculate EF for each workout
  // EF = Normalized Power / Average Heart Rate
  // Decoupling (Pa:Hr) would ideally come from the source (Intervals.icu/Strava Analysis)
  // If we don't have decoupling pre-calculated, we can't accurately calc it from summary stats alone
  // So we'll check if 'efficiencyFactor' or 'decoupling' is in rawJson, or estimate EF.

  const data = buildEfficiencyTrendData(relevantWorkouts)

  return {
    trends: data
  }
})
