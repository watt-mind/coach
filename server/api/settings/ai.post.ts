import { z } from 'zod'
import { defineEventHandler, createError, readBody } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'

defineRouteMeta({
  openAPI: {
    tags: ['Settings'],
    summary: 'Update AI settings',
    description: 'Updates the AI preferences for the authenticated user.',
    security: [{ bearerAuth: [] }],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              aiPersona: {
                type: 'string',
                enum: ['Analytical', 'Supportive', 'Drill Sergeant', 'Motivational']
              },
              aiModelPreference: { type: 'string', enum: ['flash', 'pro', 'experimental'] },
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
              nutritionTrackingEnabled: { type: 'boolean' },
              updateWorkoutNotesEnabled: { type: 'boolean' },
              nickname: { type: 'string', nullable: true },
              aiTtsStyle: { type: 'string', enum: ['coach', 'calm', 'direct', 'energetic'] },
              aiTtsVoiceName: { type: 'string' },
              aiTtsSpeed: { type: 'string', enum: ['slow', 'normal', 'fast'] },
              aiTtsAutoReadMessages: { type: 'boolean' }
            }
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                settings: {
                  type: 'object',
                  properties: {
                    aiPersona: { type: 'string' },
                    aiModelPreference: { type: 'string' },
                    aiAutoAnalyzeWorkouts: { type: 'boolean' },
                    aiAutoAnalyzeNutrition: { type: 'boolean' },
                    aiRequireToolApproval: { type: 'boolean' },
                    aiMemoryEnabled: { type: 'boolean' },
                    aiContext: { type: 'string', nullable: true },
                    nutritionTrackingEnabled: { type: 'boolean' },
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
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' }
    }
  }
})

const validPersonas = ['Analytical', 'Supportive', 'Drill Sergeant', 'Motivational'] as const
const validModels = ['flash', 'pro', 'experimental'] as const
const validTtsStyles = ['coach', 'calm', 'direct', 'energetic'] as const
const validTtsSpeeds = ['slow', 'normal', 'fast'] as const
const validTtsVoices = [
  'Zephyr',
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
  'Pulcherrima',
  'Achird',
  'Zubenelgenubi',
  'Vindemiatrix',
  'Sadachbia',
  'Sadaltager',
  'Sulafat'
] as const

const aiSettingsSchema = z.object({
  aiPersona: z.enum(validPersonas).optional(),
  aiModelPreference: z.enum(validModels).optional(),
  aiAutoAnalyzeWorkouts: z.boolean().optional(),
  aiAutoAnalyzeNutrition: z.boolean().optional(),
  aiAutoAnalyzeReadiness: z.boolean().optional(),
  aiRequireToolApproval: z.boolean().optional(),
  aiProactivityEnabled: z.boolean().optional(),
  aiWeeklySummaryEnabled: z.boolean().optional(),
  aiConversationalEngagement: z.boolean().optional(),
  aiMemoryEnabled: z.boolean().optional(),
  aiDeepAnalysisEnabled: z.boolean().optional(),
  aiContext: z.string().nullable().optional(),
  nutritionTrackingEnabled: z.boolean().optional(),
  updateWorkoutNotesEnabled: z.boolean().optional(),
  nickname: z.string().nullable().optional(),
  aiTtsStyle: z.enum(validTtsStyles).optional(),
  aiTtsVoiceName: z.enum(validTtsVoices).optional(),
  aiTtsSpeed: z.enum(validTtsSpeeds).optional(),
  aiTtsAutoReadMessages: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['profile:write'])

  const parsed = aiSettingsSchema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message: 'Invalid AI settings payload'
    })
  }
  const {
    aiPersona,
    aiModelPreference,
    aiAutoAnalyzeWorkouts,
    aiAutoAnalyzeNutrition,
    aiAutoAnalyzeReadiness,
    aiRequireToolApproval,
    aiProactivityEnabled,
    aiWeeklySummaryEnabled,
    aiConversationalEngagement,
    aiMemoryEnabled,
    aiDeepAnalysisEnabled,
    aiContext,
    nutritionTrackingEnabled,
    updateWorkoutNotesEnabled,
    nickname,
    aiTtsStyle,
    aiTtsVoiceName,
    aiTtsSpeed,
    aiTtsAutoReadMessages
  } = parsed.data

  const user = await prisma.user.update({
    where: { id: authUser.id },
    data: {
      ...(aiPersona !== undefined && { aiPersona }),
      ...(aiModelPreference !== undefined && { aiModelPreference }),
      ...(aiAutoAnalyzeWorkouts !== undefined && { aiAutoAnalyzeWorkouts }),
      ...(aiAutoAnalyzeNutrition !== undefined && { aiAutoAnalyzeNutrition }),
      ...(aiAutoAnalyzeReadiness !== undefined && { aiAutoAnalyzeReadiness }),
      ...(aiRequireToolApproval !== undefined && { aiRequireToolApproval }),
      ...(aiProactivityEnabled !== undefined && { aiProactivityEnabled }),
      ...(aiWeeklySummaryEnabled !== undefined && { aiWeeklySummaryEnabled }),
      ...(aiConversationalEngagement !== undefined && { aiConversationalEngagement }),
      ...(aiMemoryEnabled !== undefined && { aiMemoryEnabled }),
      ...(aiDeepAnalysisEnabled !== undefined && { aiDeepAnalysisEnabled }),
      ...(aiContext !== undefined && { aiContext }),
      ...(nutritionTrackingEnabled !== undefined && { nutritionTrackingEnabled }),
      ...(updateWorkoutNotesEnabled !== undefined && { updateWorkoutNotesEnabled }),
      ...(nickname !== undefined && { nickname }),
      ...(aiTtsStyle !== undefined && { aiTtsStyle }),
      ...(aiTtsVoiceName !== undefined && { aiTtsVoiceName }),
      ...(aiTtsSpeed !== undefined && { aiTtsSpeed }),
      ...(aiTtsAutoReadMessages !== undefined && { aiTtsAutoReadMessages })
    },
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

  return {
    success: true,
    settings: user
  }
})
