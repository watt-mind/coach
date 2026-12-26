import { requireAuth } from '../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../utils/acting-as-athlete'
import { prisma } from '../../utils/db'
import {
  applyMeasurementCorrections,
  USER_EDITED_KEY
} from '../../utils/services/bodyMeasurementService'
import { athleteMetricsService } from '../../utils/athleteMetricsService'
import {
  isWipedMeasurement,
  MAYBE_ENTERED_WHERE,
  withoutImportedWellness,
  type WipedDay
} from '../../utils/wellness-wipe'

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
  const wipe = () =>
    prisma.$transaction(
      async (tx) => {
        // Locked until commit, so that an edit or import cannot write in between.
        const stored = await tx.$queryRaw<
          { id: string }[]
        >`SELECT "id" FROM "Wellness" WHERE "userId" = ${userId} FOR UPDATE`

        // Also their copies in Measurements: a correction of one must be read, not deleted unseen.
        await tx.$queryRaw`SELECT "id" FROM "BodyMeasurementEntry" WHERE "userId" = ${userId} AND "sourceRefType" = 'wellness' FOR UPDATE`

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

        const days = new Map<string, WipedDay>(stored.map(({ id }) => [id, 'delete']))
        let stripped = 0
        for (const [index, row] of rows.entries()) {
          const { weight, bodyFat } = correctedRows[index]!
          const result = withoutImportedWellness(row, {
            ...(weight !== null && weight !== row.weight ? { weight } : {}),
            ...(bodyFat !== null && bodyFat !== row.bodyFat ? { bodyFat } : {})
          })
          days.set(row.id, result)
          if (result === 'delete' || result === 'keep') continue
          await tx.wellness.update({ where: { id: row.id }, data: result })
          stripped++
        }

        const { count } = await tx.wellness.deleteMany({
          // Only the locked days: one that was entered since then is none of the wiped data.
          where: { userId, id: { in: [...days.keys()].filter((id) => days.get(id) === 'delete') } }
        })

        // Measurements holds a copy of every imported weight and body composition.
        const measurements = await tx.bodyMeasurementEntry.findMany({
          where: { userId, sourceRefType: 'wellness' }
        })
        const wiped = measurements.filter((entry) =>
          isWipedMeasurement(entry, days.get(entry.sourceRefId ?? '') ?? 'unknown')
        )
        await tx.bodyMeasurementEntry.deleteMany({
          where: { userId, id: { in: wiped.map(({ id }) => id) } }
        })
        return count + stripped
      },
      { maxWait: 10_000, timeout: 60_000 }
    )
  const wellnessCount = await athleteMetricsService.withFuelingFollowingWeight(userId, wipe)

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
