import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getUserAiSettings } from '../../../../server/utils/ai-user-settings'
import { prisma } from '../../../../server/utils/db'

// Which level a plan allows is tested in ai-model-access.test.ts.
vi.mock('../../../../server/utils/ai-model-access', () => ({
  resolveModelPreference: async (_userId: string, preference: string) => preference
}))
// Mock prisma
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    }
  }
}))

describe('getUserAiSettings', () => {
  const userId = 'user-123'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should return user settings including aiContext when user exists', async () => {
    const mockUser = {
      aiPersona: 'Drill Sergeant',
      aiModelPreference: 'pro',
      aiAutoAnalyzeWorkouts: true,
      aiAutoAnalyzeNutrition: true,
      aiAutoAnalyzeReadiness: true,
      aiProactivityEnabled: true,
      aiWeeklySummaryEnabled: true,
      aiConversationalEngagement: false,
      aiMemoryEnabled: true,
      aiContext: 'I have a sore knee.'
    }

    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser as any)

    const result = await getUserAiSettings(userId)

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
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

    expect(result).toEqual({
      aiPersona: 'Drill Sergeant',
      aiModelPreference: 'pro',
      aiAutoAnalyzeWorkouts: true,
      aiAutoAnalyzeNutrition: true,
      aiAutoAnalyzeReadiness: true,
      aiRequireToolApproval: false,
      aiProactivityEnabled: true,
      aiWeeklySummaryEnabled: true,
      aiConversationalEngagement: false,
      aiMemoryEnabled: true,
      aiContext: 'I have a sore knee.',
      nickname: undefined,
      nutritionTrackingEnabled: true,
      updateWorkoutNotesEnabled: true,
      aiTtsStyle: 'coach',
      aiTtsVoiceName: 'Kore',
      aiTtsSpeed: 'normal',
      aiTtsAutoReadMessages: false
    })
  })

  it('should return default settings with null aiContext when user does not exist', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null)

    const result = await getUserAiSettings(userId)

    expect(result).toEqual({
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
      name: null,
      nickname: null,
      nutritionTrackingEnabled: true,
      updateWorkoutNotesEnabled: true,
      aiTtsStyle: 'coach',
      aiTtsVoiceName: 'Kore',
      aiTtsSpeed: 'normal',
      aiTtsAutoReadMessages: false
    })
  })

  it('pauses the automatic analyses after the AI permission was withdrawn', async () => {
    const switches = {
      aiAutoAnalyzeWorkouts: true,
      aiAutoAnalyzeNutrition: true,
      aiAutoAnalyzeReadiness: true
    }
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      ...switches,
      aiConsentGranted: false
    } as any)
    await expect(getUserAiSettings(userId)).resolves.toMatchObject({
      aiAutoAnalyzeWorkouts: false,
      aiAutoAnalyzeNutrition: false,
      aiAutoAnalyzeReadiness: false
    })

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      ...switches,
      aiConsentGranted: null
    } as any)
    await expect(getUserAiSettings(userId)).resolves.toMatchObject(switches)
  })

  it('should return default values for missing user fields', async () => {
    const mockUser = {
      // Missing fields
    }

    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser as any)

    const result = await getUserAiSettings(userId)

    expect(result).toEqual({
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
      aiContext: undefined,
      nickname: undefined,
      nutritionTrackingEnabled: true,
      updateWorkoutNotesEnabled: true,
      aiTtsStyle: 'coach',
      aiTtsVoiceName: 'Kore',
      aiTtsSpeed: 'normal',
      aiTtsAutoReadMessages: false
    })
  })
})
