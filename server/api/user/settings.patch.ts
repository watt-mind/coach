import { z } from 'zod/v3'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { athleteMetricsService } from '../../utils/athleteMetricsService'
import { mergeDashboardSettings } from '../../../shared/dashboard-settings'

const updateSettingsSchema = z.object({
  dashboardSettings: z.object({}).passthrough().optional()
  // Can add other settings here later
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.id) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized'
    })
  }

  const userId = session.user.id
  const body = await readBody(event)
  const validateResult = updateSettingsSchema.safeParse(body)

  if (!validateResult.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Validation Error',
      data: validateResult.error.issues
    })
  }

  const validBody = validateResult.data

  // Locked, because pages send only what changed: a parallel request would undo this one.
  const save = () =>
    prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
      const currentUser = await tx.user.findUnique({
        where: { id: userId },
        select: { dashboardSettings: true }
      })
      return tx.user.update({
        where: { id: userId },
        data: validBody.dashboardSettings
          ? {
              dashboardSettings: mergeDashboardSettings(
                currentUser?.dashboardSettings as any,
                validBody.dashboardSettings
              )
            }
          : {},
        select: { dashboardSettings: true }
      })
    })
  // The preferred weight source is stored here, so this can change the weight in use.
  const updatedUser =
    validBody.dashboardSettings && 'bodyMetrics' in validBody.dashboardSettings
      ? await athleteMetricsService.withFuelingFollowingWeight(userId, save)
      : await save()

  return {
    success: true,
    settings: updatedUser.dashboardSettings
  }
})
