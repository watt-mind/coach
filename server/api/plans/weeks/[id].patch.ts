import { requireAuth } from '../../../utils/auth-guard'
import { trainingWeekRepository } from '../../../utils/repositories/trainingWeekRepository'
import { recoveryTargets, saveWeekOff } from '../../../utils/plans/change-week'
import { completeWeekFocus } from '../../../utils/plans/complete-week-focus'
import { outdatedTssTarget, scaleTssTargetToVolume } from '../../../utils/plans/week-targets'
import { GOAL_MESSAGES } from '../../../utils/goal-errors'
import { isRestWeek } from '../../../../shared/rest-week'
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
          plan: { select: { id: true, userId: true } }
        }
      }
    }
  })

  if (!week || (week.block as any).plan.userId !== user.id) {
    throw createError({ statusCode: 404, message: 'Week not found' })
  }

  const data = { ...validation.data, ...completeWeekFocus(week, validation.data) }
  if (data.volumeTargetMinutes !== undefined && data.tssTarget === undefined) {
    data.tssTarget = scaleTssTargetToVolume(week, data.volumeTargetMinutes)
  }

  const planId = (week.block as any).plan.id
  const hasTargets = data.volumeTargetMinutes !== undefined || data.tssTarget !== undefined
  if (data.isRecovery !== undefined && !hasTargets) {
    Object.assign(data, await recoveryTargets(week, planId, data.isRecovery))
  }
  Object.assign(data, outdatedTssTarget(week, data))

  // Update the week
  const isWeekOff = data.volumeTargetMinutes !== undefined && isRestWeek(data)
  const updatedWeek = isWeekOff
    ? await saveWeekOff(user.id, week, planId, (tx) =>
        trainingWeekRepository.update(weekId!, data, tx)
      )
    : await trainingWeekRepository.update(weekId!, data)

  return {
    success: true,
    week: updatedWeek
  }
})
