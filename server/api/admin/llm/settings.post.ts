import { z } from 'zod'
import { defineEventHandler, createError, readBody } from 'h3'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { getModelProvider } from '../../../utils/ai-config'
import { isModelConfigured } from '../../../utils/ai-models'
import { refreshLlmSettingsCache } from '../../../utils/ai-operation-settings'

const nullableInt = z.union([z.null(), z.coerce.number().int().min(0)]).optional()

const llmSettingsActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_level'),
    levelId: z.string().min(1),
    model: z.string().min(1),
    modelId: z.string().min(1),
    thinkingBudget: z.coerce.number().int().min(0),
    thinkingLevel: z.string().nullable().optional(),
    maxSteps: z.coerce.number().int().min(1)
  }),
  z.object({
    action: z.literal('upsert_override'),
    levelId: z.string().min(1).optional(),
    overrideId: z.string().min(1).optional(),
    operation: z.string().min(1).optional(),
    model: z.string().nullable().optional(),
    modelId: z.string().nullable().optional(),
    thinkingBudget: nullableInt,
    thinkingLevel: z.string().nullable().optional(),
    maxSteps: nullableInt
  }),
  z.object({
    action: z.literal('delete_override'),
    overrideId: z.string().min(1)
  })
])

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const parsed = llmSettingsActionSchema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid LLM settings payload' })
  }
  const body = parsed.data

  // Such a setting would do nothing: every call would stay on Gemini.
  const modelId = 'modelId' in body ? body.modelId : null
  if (modelId && getModelProvider(modelId) === 'azure' && !isModelConfigured(modelId)) {
    throw createError({
      statusCode: 400,
      statusMessage: `${modelId} needs AZURE_RESOURCE_NAME and AZURE_API_KEY on the server`
    })
  }

  try {
    if (body.action === 'update_level') {
      await prisma.llmAnalysisLevelSettings.update({
        where: { id: body.levelId },
        data: {
          model: body.model,
          modelId: body.modelId,
          thinkingBudget: body.thinkingBudget,
          thinkingLevel: body.thinkingLevel ?? undefined,
          maxSteps: body.maxSteps
        }
      })
    } else if (body.action === 'upsert_override') {
      if (body.overrideId) {
        await prisma.llmOperationOverride.update({
          where: { id: body.overrideId },
          data: {
            model: body.model,
            modelId: body.modelId,
            thinkingBudget: body.thinkingBudget,
            thinkingLevel: body.thinkingLevel,
            maxSteps: body.maxSteps
          }
        })
      } else {
        if (!body.levelId || !body.operation) {
          throw createError({
            statusCode: 400,
            statusMessage: 'levelId and operation are required to create an override'
          })
        }
        await prisma.llmOperationOverride.create({
          data: {
            analysisLevelSettingsId: body.levelId,
            operation: body.operation,
            model: body.model ?? null,
            modelId: body.modelId ?? null,
            thinkingBudget: body.thinkingBudget ?? null,
            thinkingLevel: body.thinkingLevel ?? null,
            maxSteps: body.maxSteps ?? null
          }
        })
      }
    } else {
      await prisma.llmOperationOverride.delete({
        where: { id: body.overrideId }
      })
    }

    // Refresh the in-memory cache so changes take effect immediately
    await refreshLlmSettingsCache()

    return { success: true }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('[Admin] Failed to update LLM settings:', error)
    throw createError({ statusCode: 500, statusMessage: 'Internal Server Error' })
  }
})
