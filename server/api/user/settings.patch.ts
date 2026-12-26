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

  // Fetch current user to merge JSON settings
  const currentUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { dashboardSettings: true }
  })

  const currentSettings = (currentUser?.dashboardSettings as any) || {}
  const updateData: any = {}

  if (validBody.dashboardSettings) {
    updateData.dashboardSettings = mergeDashboardSettings(
      currentSettings,
      validBody.dashboardSettings
    )
  }

  const save = () =>
    prisma.user.update({
      where: { id: userId },
      data: updateData,
      select: {
        dashboardSettings: true
      }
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
