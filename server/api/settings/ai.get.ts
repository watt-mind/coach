import { defineEventHandler, createError } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'

defineRouteMeta({
  openAPI: {
    tags: ['Settings'],
    summary: 'Get AI settings',
    description: 'Returns the AI preferences for the authenticated user.',
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                aiPersona: { type: 'string' },
                aiModelPreference: { type: 'string' },
                aiAutoAnalyzeWorkouts: { type: 'boolean' },
                aiAutoAnalyzeNutrition: { type: 'boolean' },
                aiAutoAnalyzeReadiness: { type: 'boolean' },
                aiRequireToolApproval: { type: 'boolean' },
                aiProactivityEnabled: { type: 'boolean' },
                aiWeeklySummaryEnabled: { type: 'boolean' },
                aiConversationalEngagement: { type: 'boolean' },
                aiMemoryEnabled: { type: 'boolean' },
                aiDeepAnalysisEnabled: { type: 'boolean' },
                aiContext: { type: 'string', nullable: true },
                updateWorkoutNotesEnabled: { type: 'boolean' },
                nickname: { type: 'string', nullable: true },
                aiTtsStyle: { type: 'string' },
                aiTtsVoiceName: { type: 'string' },
                aiTtsSpeed: { type: 'string' },
                aiTtsAutoReadMessages: { type: 'boolean' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'User not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['profile:read'])

  const user = await prisma.user.findUnique({
    where: { id: authUser.id },
    select: {
      aiPersona: true,
      aiModelPreference: true,
      aiAutoAnalyzeWorkouts: true,
      aiAutoAnalyzeNutrition: true,
      aiAutoAnalyzeReadiness: true,
      aiRequireToolApproval: true,
      aiProactivityEnabled: true,
      aiWeeklySummaryEnabled: true,
      aiConversationalEngagement: true,
      aiMemoryEnabled: true,
      aiDeepAnalysisEnabled: true,
      aiContext: true,
      nutritionTrackingEnabled: true,
      updateWorkoutNotesEnabled: true,
      nickname: true,
      aiTtsStyle: true,
      aiTtsVoiceName: true,
      aiTtsSpeed: true,
      aiTtsAutoReadMessages: true
    }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  return {
    aiPersona: user.aiPersona || 'Supportive',
    aiModelPreference: user.aiModelPreference || 'flash',
    aiAutoAnalyzeWorkouts: user.aiAutoAnalyzeWorkouts ?? false,
    aiAutoAnalyzeNutrition: user.aiAutoAnalyzeNutrition ?? false,
    aiAutoAnalyzeReadiness: user.aiAutoAnalyzeReadiness ?? false,
    aiRequireToolApproval: user.aiRequireToolApproval ?? false,
    aiProactivityEnabled: user.aiProactivityEnabled ?? false,
    aiWeeklySummaryEnabled: user.aiWeeklySummaryEnabled ?? true,
    aiConversationalEngagement: user.aiConversationalEngagement ?? true,
    aiMemoryEnabled: user.aiMemoryEnabled ?? false,
    aiDeepAnalysisEnabled: user.aiDeepAnalysisEnabled ?? false,
    aiContext: user.aiContext,
    nutritionTrackingEnabled: user.nutritionTrackingEnabled ?? true,
    updateWorkoutNotesEnabled: user.updateWorkoutNotesEnabled ?? true,
    nickname: user.nickname,
    aiTtsStyle: user.aiTtsStyle || 'coach',
    aiTtsVoiceName: user.aiTtsVoiceName || 'Kore',
    aiTtsSpeed: user.aiTtsSpeed || 'normal',
    aiTtsAutoReadMessages: user.aiTtsAutoReadMessages ?? false
  }
})
