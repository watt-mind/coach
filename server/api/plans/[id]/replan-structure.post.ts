import { requireAuth } from '../../../utils/auth-guard'
import { planService } from '../../../utils/services/planService'
import { z } from 'zod/v3'

const replanSchema = z.object({
  blocks: z.array(
    z.object({
      id: z.string().optional(),
      name: z.string(),
      type: z.string(),
      primaryFocus: z.string(),
      // The service refuses more than 12, except for blocks that are already longer.
      durationWeeks: z.number().int().min(1).max(104),
      order: z.number().int(),
      recoveryWeekIndex: z.number().int().nullable().optional(),
      progressionLogic: z.string().nullable().optional()
    })
  ),
  // The blocks as they were when the editor was opened. Older clients leave it out.
  baseBlocks: z.array(z.object({ id: z.string(), updatedAt: z.string().datetime() })).optional(),
  // The open generated sessions of removed weeks that a confirmed question was about. The others
  // of these weeks stay on the calendar. Clients that ask without a list leave it out.
  removedGeneratedIds: z.array(z.string()).optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['plan:write'])

  const planId = getRouterParam(event, 'id')
  const body = await readBody(event)

  const validation = replanSchema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const { blocks: newBlockConfigs, baseBlocks, removedGeneratedIds } = validation.data

  try {
    return await planService.replanStructure(
      user.id,
      planId!,
      newBlockConfigs,
      baseBlocks,
      removedGeneratedIds
    )
  } catch (error: any) {
    throw createError({ statusCode: error.statusCode || 400, message: error.message })
  }
})
