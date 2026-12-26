import { requireAuth } from '../../../utils/auth-guard'
import { trainingWeekRepository } from '../../../utils/repositories/trainingWeekRepository'
import { scaleTssTargetToVolume } from '../../../utils/plans/week-targets'
import { GOAL_MESSAGES } from '../../../utils/goal-errors'
import { MAX_WEEKLY_HOURS, MAX_WEEKLY_TSS } from '../../../../shared/goal-checks'
import { z } from 'zod/v3'

const updateWeekSchema = z.object({
  focusKey: z.string().optional(),
  focusLabel: z.string().optional(),
  volumeTargetMinutes: z
    .number()
    .int()
    .min(0)
    .max(MAX_WEEKLY_HOURS * 60, GOAL_MESSAGES.hours)
    .optional(),
  tssTarget: z
    .number()
    .int()
    .min(0, GOAL_MESSAGES.load)
    .max(MAX_WEEKLY_TSS, GOAL_MESSAGES.load)
    .optional(),
  isRecovery: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['plan:write'])

  const weekId = getRouterParam(event, 'id')
  const body = await readBody(event)

  const validation = updateWeekSchema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.issues[0]!.message })
  }

  // Verify ownership
  const week = await trainingWeekRepository.getById(weekId!, {
    include: {
      block: {
        include: {
          plan: { select: { userId: true } }
        }
      }
    }
  })

  if (!week || (week.block as any).plan.userId !== user.id) {
    throw createError({ statusCode: 404, message: 'Week not found' })
  }

  const data = { ...validation.data }
  if (data.volumeTargetMinutes !== undefined && data.tssTarget === undefined) {
    data.tssTarget = scaleTssTargetToVolume(week, data.volumeTargetMinutes)
  }

  // Update the week
  const updatedWeek = await trainingWeekRepository.update(weekId!, data)

  return {
    success: true,
    week: updatedWeek
  }
})
