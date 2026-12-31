import { resolveModelPreference } from './ai-model-access'
import { prisma } from './db'
import { getModelProvider, MODEL_NAMES, resolveModelId, type GeminiModel } from './ai-config'
import { isModelConfigured } from './ai-models'
import { withGeminiModel } from './gemini-fallback'

export interface LlmOperationSettings {
  model: GeminiModel
  modelId: string
  thinkingBudget: number
  thinkingLevel: 'minimal' | 'low' | 'medium' | 'high'
  maxSteps: number
}

// Memory cache to avoid DB hits on every LLM call
// Keyed by "level:operation" or "level:default"
let settingsCache: Record<string, LlmOperationSettings> = {}
let lastCacheUpdate = 0
const CACHE_TTL = 60 * 1000 // 1 minute

const DEFAULT_FLASH_SETTINGS: LlmOperationSettings = {
  model: 'flash',
  modelId: MODEL_NAMES.flash,
  thinkingBudget: 2000,
  thinkingLevel: 'low',
  maxSteps: 3
}

/** This version of the mobile app's AI permission names Google as the only receiver. */
const CONSENT_FOR_GOOGLE_ONLY = '1'

/**
 * Data goes to Azure only for an athlete whose permission covers it. Everyone else, and a call that
 * names no athlete, stays on Gemini, as does a server without the Azure keys.
 */
async function withAllowedModel(
  settings: LlmOperationSettings,
  userId?: string
): Promise<LlmOperationSettings> {
  const modelId = resolveModelId(settings.modelId)
  if (getModelProvider(modelId) === 'gemini') return { ...settings, modelId }

  const user =
    userId && isModelConfigured(modelId)
      ? await prisma.user.findUnique({
          where: { id: userId },
          select: { aiConsentGranted: true, aiConsentVersion: true }
        })
      : null
  const allowed =
    user && user.aiConsentGranted !== false && user.aiConsentVersion !== CONSENT_FOR_GOOGLE_ONLY
  return allowed ? { ...settings, modelId } : withGeminiModel(settings)
}

/**
 * Get LLM settings based on user AI preference, with optional operation override
 */
export async function getLlmOperationSettings(
  userId?: string,
  operation?: string,
  modelPreference?: string | null
): Promise<LlmOperationSettings> {
  // 1. Resolve Analysis Level
  let level = 'flash'

  if (modelPreference) {
    level = modelPreference
  } else if (userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        aiModelPreference: true
      }
    })

    if (user?.aiModelPreference) {
      level = await resolveModelPreference(userId, user.aiModelPreference)
    }
  }

  // 2. Check Cache
  const now = Date.now()
  if (now - lastCacheUpdate > CACHE_TTL || Object.keys(settingsCache).length === 0) {
    await refreshLlmSettingsCache()
  }

  // 3. Resolve Hierarchy: Operation Override > Level Default > Global Default
  if (operation) {
    const overrideKey = `${level}:${operation}`
    if (settingsCache[overrideKey]) {
      return withAllowedModel(settingsCache[overrideKey], userId)
    }
  }

  const defaultKey = `${level}:default`
  return withAllowedModel(settingsCache[defaultKey] || DEFAULT_FLASH_SETTINGS, userId)
}

/** The model for small jobs around the chat: the one of the standard level, or the job's override. */
export async function getSmallJobModelId(userId: string, operation: string): Promise<string> {
  return (await getLlmOperationSettings(userId, operation, 'flash')).modelId
}

/**
 * Refresh the global settings cache from DB
 */
export async function refreshLlmSettingsCache() {
  const [allLevelSettings, allOverrides] = await Promise.all([
    prisma.llmAnalysisLevelSettings.findMany(),
    prisma.llmOperationOverride.findMany()
  ])

  const newCache: Record<string, LlmOperationSettings> = {}

  for (const s of allLevelSettings) {
    const levelDefault: LlmOperationSettings = {
      model: s.model as GeminiModel,
      modelId: s.modelId,
      thinkingBudget: s.thinkingBudget,
      thinkingLevel: s.thinkingLevel as any,
      maxSteps: s.maxSteps
    }

    // Store level default
    newCache[`${s.level}:default`] = levelDefault

    // Store operation overrides
    const levelOverrides = allOverrides.filter((o) => o.analysisLevelSettingsId === s.id)
    for (const o of levelOverrides) {
      newCache[`${s.level}:${o.operation}`] = {
        model: (o.model as GeminiModel) || levelDefault.model,
        modelId: o.modelId || levelDefault.modelId,
        thinkingBudget: o.thinkingBudget ?? levelDefault.thinkingBudget,
        thinkingLevel: (o.thinkingLevel as any) || levelDefault.thinkingLevel,
        maxSteps: o.maxSteps ?? levelDefault.maxSteps
      }
    }
  }

  settingsCache = newCache
  lastCacheUpdate = Date.now()
}
