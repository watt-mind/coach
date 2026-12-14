import { prisma } from './db'
import { getFlashModelId, resolveModelId, type AiModelTier } from './ai-config'

export interface LlmOperationSettings {
  model: AiModelTier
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

// Used when neither a DB row nor an env override resolves a model. Thinking fields are
// vestigial: Ollama Cloud has no per-call thinking control, so nothing reads them at
// call time — they stay in the type and schema to avoid a data migration.
const DEFAULT_FLASH_SETTINGS: LlmOperationSettings = {
  model: 'flash',
  modelId: getFlashModelId(),
  thinkingBudget: 0,
  thinkingLevel: 'low',
  maxSteps: 3
}

function withResolvedModelId(settings: LlmOperationSettings): LlmOperationSettings {
  return {
    ...settings,
    modelId: resolveModelId(settings.modelId)
  }
}

/**
 * Get LLM settings based on user AI preference, with optional operation override
 */
export async function getLlmOperationSettings(
  userId?: string,
  operation?: string
): Promise<LlmOperationSettings> {
  // 1. Resolve Analysis Level
  let level = 'flash'

  if (userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        aiModelPreference: true
      }
    })

    if (user?.aiModelPreference) {
      level = user.aiModelPreference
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
      return withResolvedModelId(settingsCache[overrideKey])
    }
  }

  const defaultKey = `${level}:default`
  return withResolvedModelId(settingsCache[defaultKey] || DEFAULT_FLASH_SETTINGS)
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
      model: s.model as AiModelTier,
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
        model: (o.model as AiModelTier) || levelDefault.model,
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
