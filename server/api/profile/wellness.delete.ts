import { requireAuth } from '../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../utils/acting-as-athlete'
import { prisma } from '../../utils/db'
import {
  applyMeasurementCorrections,
  USER_EDITED_KEY
} from '../../utils/services/bodyMeasurementService'
import { MAYBE_ENTERED_WHERE, withoutImportedWellness } from '../../utils/wellness-wipe'

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Wipe Wellness Data',
    description:
      'Removes all imported wellness data. Values the athlete entered or corrected stay.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                counts: {
                  type: 'object',
                  properties: {
                    wellness: { type: 'integer' },
                    dailyMetrics: { type: 'integer' }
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
  const user = await requireAuth(event, ['health:write'])
  rejectWhileActingAsAthlete(event.context.session)
  const userId = user.id

  // 1. Delete the imported Wellness data, field by field
  const wellnessCount = await prisma.$transaction(
    async (tx) => {
      // Locked until commit, so that an edit or import cannot write in between.
      await tx.$queryRaw`SELECT "id" FROM "Wellness" WHERE "userId" = ${userId} FOR UPDATE`

      const correctedEntries = await tx.bodyMeasurementEntry.findMany({
        where: {
          userId,
          sourceRefType: 'wellness',
          isDeleted: false,
          customMetrics: { path: [USER_EDITED_KEY], equals: true }
        },
        select: { sourceRefId: true }
      })
      const correctedIds = correctedEntries.flatMap(({ sourceRefId }) => sourceRefId ?? [])
      const rows = await tx.wellness.findMany({
        where: { userId, OR: [...MAYBE_ENTERED_WHERE.OR, { id: { in: correctedIds } }] }
      })
      const correctedRows = await applyMeasurementCorrections(userId, rows, tx)

      const keptIds: string[] = []
      let stripped = 0
      for (const [index, row] of rows.entries()) {
        const { weight, bodyFat } = correctedRows[index]!
        const result = withoutImportedWellness(row, {
          ...(weight !== null && weight !== row.weight ? { weight } : {}),
          ...(bodyFat !== null && bodyFat !== row.bodyFat ? { bodyFat } : {})
        })
        if (result === 'delete') continue
        keptIds.push(row.id)
        if (result === 'keep') continue
        await tx.wellness.update({ where: { id: row.id }, data: result })
        stripped++
      }

      const { count } = await tx.wellness.deleteMany({
        where: { userId, id: { notIn: keptIds } }
      })
      return count + stripped
    },
    { maxWait: 10_000, timeout: 60_000 }
  )

  // 2. Delete DailyMetric records (Intervals metadata)
  const dailyMetricsDelete = await prisma.dailyMetric.deleteMany({
    where: { userId }
  })

  return {
    success: true,
    counts: {
      wellness: wellnessCount,
      dailyMetrics: dailyMetricsDelete.count
    }
  }
})
