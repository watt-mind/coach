import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import { planService } from '../../../utils/services/planService'

const settingsSchema = z
  .object({
    volumeHours: z.number().min(1).max(40),
    recoveryRhythm: z.number().int().min(2).max(5),
    strategy: z.enum(['LINEAR', 'UNDULATING', 'BLOCK', 'POLARIZED', 'REVERSE', 'MAINTENANCE']),
    customInstructions: z.string().max(5000)
  })
  .partial()

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['plan:write'])

  const validation = settingsSchema.safeParse(await readBody(event))
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  return planService.updateSettings(user.id, getRouterParam(event, 'id')!, validation.data)
})
