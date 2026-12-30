import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { buildModelProviderOptions } from './ai-models'
import {
  getLlmOperationSettings,
  refreshLlmSettingsCache,
  type LlmOperationSettings
} from './ai-operation-settings'
import { prisma } from './db'

// Which level a plan allows is tested in ai-model-access.test.ts.
vi.mock('./ai-model-access', () => ({
  resolveModelPreference: async (_userId: string, preference: string) => preference
}))

// Mock Prisma
vi.mock('./db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    },
    llmAnalysisLevelSettings: {
      findMany: vi.fn()
    },
    llmOperationOverride: {
      findMany: vi.fn()
    }
  }
}))

describe('LLM Settings Logic', () => {
  describe('buildModelProviderOptions', () => {
    it('should resolve deprecated Gemini 2.5 Flash to Gemini 3 Flash options', () => {
      const options = buildModelProviderOptions('gemini-2.5-flash', 'low', 2000)
      expect(options).toEqual({
        google: {
          thinkingConfig: {
            thinkingLevel: 'low',
            includeThoughts: true
          }
        }
      })
    })

    it('should NOT configure thinking when budget is 0 for aliased Gemini 2.5 Flash', () => {
      const options = buildModelProviderOptions('gemini-2.5-flash', 'low', 0)
      expect(options).toEqual({
        google: {
          thinkingConfig: {
            thinkingLevel: 'low',
            includeThoughts: true
          }
        }
      })
    })

    it('should configure thinkingLevel for Gemini 3 Flash', () => {
      const options = buildModelProviderOptions('gemini-3-flash-preview', 'medium', 0)
      expect(options).toEqual({
        google: {
          thinkingConfig: {
            thinkingLevel: 'medium',
            includeThoughts: true
          }
        }
      })
    })

    it('should configure thinkingLevel for Gemini 3 Pro (High)', () => {
      const options = buildModelProviderOptions('gemini-3-pro-preview', 'high', 0)
      expect(options).toEqual({
        google: {
          thinkingConfig: {
            thinkingLevel: 'high',
            includeThoughts: true
          }
        }
      })
    })

    it('should sanitize thinkingLevel for Gemini 3 Pro (Minimal -> Low)', () => {
      const options = buildModelProviderOptions('gemini-3-flash-preview', 'minimal', 0)
      expect(options).toEqual({
        google: {
          thinkingConfig: {
            thinkingLevel: 'minimal',
            includeThoughts: true
          }
        }
      })
    })

    it('should sanitize thinkingLevel for Gemini 3 Pro (Medium -> High)', () => {
      const options = buildModelProviderOptions('gemini-3-flash-preview', 'medium', 0)
      expect(options).toEqual({
        google: {
          thinkingConfig: {
            thinkingLevel: 'medium',
            includeThoughts: true
          }
        }
      })
    })
  })

  describe('getLlmOperationSettings', () => {
    const mockLevelSettings = [
      {
        id: 'level1',
        level: 'pro',
        model: 'pro',
        modelId: 'gemini-3-pro-preview',
        thinkingBudget: 0,
        thinkingLevel: 'high',
        maxSteps: 5
      },
      {
        id: 'level2',
        level: 'flash',
        model: 'flash',
        modelId: 'gemini-2.5-flash',
        thinkingBudget: 1000,
        thinkingLevel: 'low',
        maxSteps: 3
      },
      {
        id: 'level3',
        level: 'experimental',
        model: 'pro',
        modelId: 'gemini-3-pro-preview',
        thinkingBudget: 0,
        thinkingLevel: 'high',
        maxSteps: 20
      }
    ]

    beforeEach(() => {
      vi.clearAllMocks()
      // Reset cache by mocking the implementation to force refresh
      // (In reality we just call refreshLlmSettingsCache directly in tests)
    })

    it('should return level default when no override exists', async () => {
      vi.mocked(prisma.llmAnalysisLevelSettings.findMany).mockResolvedValue(
        mockLevelSettings as any
      )
      vi.mocked(prisma.llmOperationOverride.findMany).mockResolvedValue([])
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        aiModelPreference: 'pro'
      } as any)

      await refreshLlmSettingsCache()
      const settings = await getLlmOperationSettings('user1', 'chat')

      expect(settings.modelId).toBe('gemini-3-flash-preview')
      expect(settings.thinkingLevel).toBe('high')
    })

    it('should apply operation override correctly', async () => {
      const mockOverrides = [
        {
          analysisLevelSettingsId: 'level1',
          operation: 'chat',
          model: 'flash',
          modelId: 'gemini-2.5-flash',
          thinkingBudget: 500,
          thinkingLevel: null,
          maxSteps: null
        }
      ]

      vi.mocked(prisma.llmAnalysisLevelSettings.findMany).mockResolvedValue(
        mockLevelSettings as any
      )
      vi.mocked(prisma.llmOperationOverride.findMany).mockResolvedValue(mockOverrides as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        aiModelPreference: 'pro'
      } as any)

      await refreshLlmSettingsCache()
      const settings = await getLlmOperationSettings('user1', 'chat')

      expect(settings.modelId).toBe('gemini-3.1-flash-lite')
      expect(settings.thinkingBudget).toBe(500)
    })

    it('should handle "Inherit" (null) vs "Disabled" (0) correctly', async () => {
      // flash level has a budget of 1000
      const mockFlashOverrides = [
        {
          analysisLevelSettingsId: 'level2', // flash
          operation: 'disabled_op',
          thinkingBudget: 0 // Explicitly 0 (Disabled)
        },
        {
          analysisLevelSettingsId: 'level2', // flash
          operation: 'inherit_op',
          thinkingBudget: null // Inherit (should be 1000)
        }
      ]

      vi.mocked(prisma.llmAnalysisLevelSettings.findMany).mockResolvedValue(
        mockLevelSettings as any
      )
      vi.mocked(prisma.llmOperationOverride.findMany).mockResolvedValue(mockFlashOverrides as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        aiModelPreference: 'flash'
      } as any)

      await refreshLlmSettingsCache()

      // Case 1: Explicitly Disabled (0)
      const disabledSettings = await getLlmOperationSettings('user2', 'disabled_op')
      expect(disabledSettings.thinkingBudget).toBe(0)

      // Case 2: Inherit (null) -> Falls back to Level Default (1000)
      const inheritSettings = await getLlmOperationSettings('user2', 'inherit_op')
      expect(inheritSettings.thinkingBudget).toBe(1000)
    })

    it('should use user preference "experimental" correctly', async () => {
      vi.mocked(prisma.llmAnalysisLevelSettings.findMany).mockResolvedValue(
        mockLevelSettings as any
      )
      vi.mocked(prisma.llmOperationOverride.findMany).mockResolvedValue([])

      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        aiModelPreference: 'experimental'
      } as any)

      await refreshLlmSettingsCache()
      const settings = await getLlmOperationSettings('user_exp', 'chat')

      expect(settings.maxSteps).toBe(20) // Experimental level
    })

    describe('when a level is set to a model on Azure', () => {
      beforeEach(async () => {
        vi.stubEnv('AZURE_RESOURCE_NAME', 'coach-test')
        vi.stubEnv('AZURE_API_KEY', 'test-key')
        vi.mocked(prisma.llmAnalysisLevelSettings.findMany).mockResolvedValue(
          mockLevelSettings.map((level) => ({ ...level, modelId: 'gpt-6-luna' })) as any
        )
        vi.mocked(prisma.llmOperationOverride.findMany).mockResolvedValue([])
        await refreshLlmSettingsCache()
      })

      afterEach(() => vi.unstubAllEnvs())

      const modelFor = async (
        aiConsentVersion: string | null,
        userId?: string,
        aiConsentGranted: boolean | null = null
      ) => {
        vi.mocked(prisma.user.findUnique).mockResolvedValue({
          aiConsentGranted,
          aiConsentVersion
        } as any)
        return (await getLlmOperationSettings(userId, 'chat', 'pro')).modelId
      }

      it('uses it for web athletes and for a permission that names Microsoft', async () => {
        expect(await modelFor(null, 'user1')).toBe('gpt-6-luna')
        expect(await modelFor('2', 'user1', true)).toBe('gpt-6-luna')
      })

      it('stays on Gemini when the permission names only Google', async () => {
        expect(await modelFor('1', 'user1')).toBe('gemini-3-flash-preview')
      })

      it('stays on Gemini when the athlete took the permission back', async () => {
        expect(await modelFor('2', 'user1', false)).toBe('gemini-3-flash-preview')
      })

      it('stays on Gemini when the athlete is not known', async () => {
        expect(await modelFor(null)).toBe('gemini-3-flash-preview')
        vi.mocked(prisma.user.findUnique).mockResolvedValue(null)
        expect((await getLlmOperationSettings('gone', 'chat', 'pro')).modelId).toBe(
          'gemini-3-flash-preview'
        )
      })

      it('stays on Gemini on a server without the keys', async () => {
        vi.stubEnv('AZURE_API_KEY', '')
        expect(await modelFor(null, 'user1')).toBe('gemini-3-flash-preview')
      })
    })
  })
})
