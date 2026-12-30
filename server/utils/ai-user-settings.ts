import { prisma } from './db'
import { allowsAutomaticAi } from './ai-consent'
import { resolveModelPreference } from './ai-model-access'
import type { GeminiModel } from './ai-config'

export interface AiSettings {
  aiPersona: string
  aiModelPreference: GeminiModel
  aiAutoAnalyzeWorkouts: boolean
  aiAutoAnalyzeNutrition: boolean
  aiAutoAnalyzeReadiness: boolean
  aiRequireToolApproval: boolean
  aiProactivityEnabled: boolean
  aiWeeklySummaryEnabled: boolean
  aiConversationalEngagement: boolean
  aiMemoryEnabled: boolean
  aiContext?: string | null
  nutritionTrackingEnabled: boolean
  updateWorkoutNotesEnabled: boolean
  name?: string | null
  nickname?: string | null
  aiTtsStyle: 'coach' | 'calm' | 'direct' | 'energetic'
  aiTtsVoiceName: string
  aiTtsSpeed: 'slow' | 'normal' | 'fast'
  aiTtsAutoReadMessages: boolean
}

const DEFAULT_SETTINGS: AiSettings = {
  aiPersona: 'Supportive',
  aiModelPreference: 'flash',
  aiAutoAnalyzeWorkouts: false,
  aiAutoAnalyzeNutrition: false,
  aiAutoAnalyzeReadiness: false,
  aiRequireToolApproval: false,
  aiProactivityEnabled: false,
  aiWeeklySummaryEnabled: true,
  aiConversationalEngagement: true,
  aiMemoryEnabled: false,
  aiContext: null,
  nutritionTrackingEnabled: true,
  updateWorkoutNotesEnabled: true,
  name: null,
  nickname: null,
  aiTtsStyle: 'coach',
  aiTtsVoiceName: 'Kore',
  aiTtsSpeed: 'normal',
  aiTtsAutoReadMessages: false
}

export async function getUserAiSettings(userId: string): Promise<AiSettings> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      aiPersona: true,
      aiModelPreference: true,
      aiAutoAnalyzeWorkouts: true,
      aiAutoAnalyzeNutrition: true,
      aiAutoAnalyzeReadiness: true,
      aiConsentGranted: true,
      aiRequireToolApproval: true,
      aiProactivityEnabled: true,
      aiWeeklySummaryEnabled: true,
      aiConversationalEngagement: true,
      aiMemoryEnabled: true,
      aiContext: true,
      nutritionTrackingEnabled: true,
      updateWorkoutNotesEnabled: true,
      name: true,
      nickname: true,
      aiTtsStyle: true,
      aiTtsVoiceName: true,
      aiTtsSpeed: true,
      aiTtsAutoReadMessages: true
    }
  })

  if (!user) {
    return DEFAULT_SETTINGS
  }

  const automaticAi = allowsAutomaticAi(user)

  return {
    aiPersona: user.aiPersona || DEFAULT_SETTINGS.aiPersona,
    // The level that may be used, which can be lower than the one that is stored.
    aiModelPreference: (await resolveModelPreference(
      userId,
      user.aiModelPreference || DEFAULT_SETTINGS.aiModelPreference
    )) as GeminiModel,
    aiAutoAnalyzeWorkouts:
      automaticAi && (user.aiAutoAnalyzeWorkouts ?? DEFAULT_SETTINGS.aiAutoAnalyzeWorkouts),
    aiAutoAnalyzeNutrition:
      automaticAi && (user.aiAutoAnalyzeNutrition ?? DEFAULT_SETTINGS.aiAutoAnalyzeNutrition),
    aiAutoAnalyzeReadiness:
      automaticAi && (user.aiAutoAnalyzeReadiness ?? DEFAULT_SETTINGS.aiAutoAnalyzeReadiness),
    aiRequireToolApproval: user.aiRequireToolApproval ?? DEFAULT_SETTINGS.aiRequireToolApproval,
    aiProactivityEnabled: user.aiProactivityEnabled ?? DEFAULT_SETTINGS.aiProactivityEnabled,
    aiWeeklySummaryEnabled: user.aiWeeklySummaryEnabled ?? DEFAULT_SETTINGS.aiWeeklySummaryEnabled,
    aiConversationalEngagement:
      user.aiConversationalEngagement ?? DEFAULT_SETTINGS.aiConversationalEngagement,
    aiMemoryEnabled: user.aiMemoryEnabled ?? DEFAULT_SETTINGS.aiMemoryEnabled,
    aiContext: user.aiContext,
    nutritionTrackingEnabled:
      user.nutritionTrackingEnabled ?? DEFAULT_SETTINGS.nutritionTrackingEnabled,
    updateWorkoutNotesEnabled:
      user.updateWorkoutNotesEnabled ?? DEFAULT_SETTINGS.updateWorkoutNotesEnabled,
    name: user.name,
    nickname: user.nickname,
    aiTtsStyle: (user.aiTtsStyle as AiSettings['aiTtsStyle']) || DEFAULT_SETTINGS.aiTtsStyle,
    aiTtsVoiceName: user.aiTtsVoiceName || DEFAULT_SETTINGS.aiTtsVoiceName,
    aiTtsSpeed: (user.aiTtsSpeed as AiSettings['aiTtsSpeed']) || DEFAULT_SETTINGS.aiTtsSpeed,
    aiTtsAutoReadMessages: user.aiTtsAutoReadMessages ?? DEFAULT_SETTINGS.aiTtsAutoReadMessages
  }
}
