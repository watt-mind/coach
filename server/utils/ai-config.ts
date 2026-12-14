import {
  DEFAULT_AUDIO_MODEL_ID,
  DEFAULT_FLASH_MODEL_ID,
  DEFAULT_PRO_MODEL_ID,
  DEFAULT_VISION_MODEL_ID,
  OLLAMA_CLOUD_MODELS,
  findOllamaCloudModel,
  type AiModelTier,
  type OllamaCloudModel
} from '../../shared/ai-models'

export type { AiModelTier, OllamaCloudModel }
export { OLLAMA_CLOUD_MODELS, findOllamaCloudModel }

/**
 * Model IDs used before the Ollama Cloud cutover. They survive in the database
 * (`LlmAnalysisLevelSettings.modelId`, `LlmOperationOverride.modelId`, historical
 * `LlmUsage.model`) and in a handful of prompt fixtures, so resolving them keeps old
 * rows working instead of sending a Gemini model name to ollama.com.
 *
 * `calculateLlmCost` looks these up against `LEGACY_GEMINI_PRICING` first, so replaying
 * historical usage (cli/llm/recalculate-costs) keeps its original Gemini rates.
 */
const LEGACY_GEMINI_MODEL_TIERS: Record<string, AiModelTier> = {
  'gemini-3.1-flash-lite-preview': 'flash',
  'gemini-3.1-flash-lite': 'flash',
  'gemini-3-flash-preview': 'pro',
  'gemini-3-pro-preview': 'pro',
  'gemini-2.5-flash': 'flash',
  'gemini-2.5-flash-lite-preview-09-2025': 'flash',
  'gemini-2.5-pro': 'pro',
  'gemini-pro-latest': 'pro',
  'gemini-flash-latest': 'flash',
  'gemini-flash-lite-latest': 'flash',
  'gemini-2.0-flash-exp': 'flash',
  'gemini-2.0-flash': 'flash',
  'gemini-2.0-flash-thinking-exp-1219': 'flash',
  'gemini-2.5-flash-preview-tts': 'flash',
  'gemini-2.5-flash-image-preview': 'flash'
}

function envModelId(key: string, fallback: string): string {
  const value = process.env[key]?.trim()
  return value || fallback
}

export function getFlashModelId(): string {
  return envModelId('OLLAMA_FLASH_MODEL', DEFAULT_FLASH_MODEL_ID)
}

export function getProModelId(): string {
  return envModelId('OLLAMA_PRO_MODEL', DEFAULT_PRO_MODEL_ID)
}

export function getVisionModelId(): string {
  return envModelId('OLLAMA_VISION_MODEL', DEFAULT_VISION_MODEL_ID)
}

export function getAudioModelId(): string {
  return envModelId('OLLAMA_AUDIO_MODEL', DEFAULT_AUDIO_MODEL_ID)
}

export function resolveTierModelId(tier: AiModelTier): string {
  return tier === 'pro' ? getProModelId() : getFlashModelId()
}

export function isLegacyGeminiModelId(modelId: string): boolean {
  return Boolean(LEGACY_GEMINI_MODEL_TIERS[modelId])
}

/**
 * Resolve a stored model ID to the model that should actually be called.
 * Legacy Gemini IDs map to the current Ollama model for their tier; anything else
 * passes through so admins can pin any Ollama Cloud model without a deploy.
 */
export function resolveModelId(modelId: string): string {
  const tier = LEGACY_GEMINI_MODEL_TIERS[modelId]
  return tier ? resolveTierModelId(tier) : modelId
}

/**
 * Historical Gemini rates, kept only so past `LlmUsage` rows can still be repriced.
 * New calls never land here because `resolveModelId` rewrites the model name.
 */
const LEGACY_GEMINI_PRICING: Record<string, { input: number; output: number; cacheInput: number }> =
  {
    'gemini-2.5-flash-preview-tts': { input: 0.5, output: 10.0, cacheInput: 0.05 },
    'gemini-3-flash-preview': { input: 0.5, output: 3.0, cacheInput: 0.05 },
    'gemini-3-pro-preview': { input: 2, output: 12.0, cacheInput: 0.2 },
    'gemini-2.5-flash': { input: 0.3, output: 2.5, cacheInput: 0.03 },
    'gemini-pro-latest': { input: 1.25, output: 10.0, cacheInput: 0.125 },
    'gemini-flash-latest': { input: 0.3, output: 2.5, cacheInput: 0.03 },
    'gemini-flash-lite-latest': { input: 0.1, output: 0.4, cacheInput: 0.01 },
    'gemini-2.5-flash-lite-preview-09-2025': { input: 0.1, output: 0.4, cacheInput: 0.01 },
    'gemini-3.1-flash-lite-preview': { input: 0.25, output: 1.5, cacheInput: 0.025 }
  }

const LEGACY_GEMINI_ALIASES: Record<string, keyof typeof LEGACY_GEMINI_PRICING> = {
  'gemini-2.5-flash-lite-preview-09-2025': 'gemini-2.5-flash-lite-preview-09-2025',
  'gemini-3.1-flash-lite': 'gemini-3.1-flash-lite-preview'
}

function ollamaPricingFor(modelId: string) {
  const model = findOllamaCloudModel(modelId)
  return model
    ? {
        input: model.pricing.input,
        output: model.pricing.output,
        cacheInput: model.pricing.cachedInput
      }
    : undefined
}

let warnedUnknownModels = new Set<string>()

/**
 * Calculate cost in USD for an LLM call.
 *
 * Resolution order:
 *   1. exact match against historical Gemini rates (replaying old usage rows),
 *   2. exact match against the Ollama Cloud catalog,
 *   3. legacy Gemini alias resolution (`gemini-3.1-flash-lite` -> preview ID),
 *   4. tier model resolution for legacy IDs that were remapped to Ollama,
 *   5. conservative fallback to the current flash model's rates.
 *
 * Ollama Cloud bills per token; DeepSeek V4.1 Flash is listed with peak and off-peak
 * rates and we use the peak rate so we never under-report spend.
 */
export function calculateLlmCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number = 0
): number {
  const legacy = LEGACY_GEMINI_PRICING[model]
  const legacyAlias = LEGACY_GEMINI_ALIASES[model]
  const rates = legacy ??
    ollamaPricingFor(model) ??
    (legacyAlias ? LEGACY_GEMINI_PRICING[legacyAlias] : undefined) ??
    ollamaPricingFor(resolveModelId(model)) ??
    ollamaPricingFor(getFlashModelId()) ?? { input: 0, output: 0, cacheInput: 0 }

  if (!legacy && !legacyAlias && !findOllamaCloudModel(model)) {
    const resolved = resolveModelId(model)
    if (!findOllamaCloudModel(resolved) && !warnedUnknownModels.has(model)) {
      warnedUnknownModels.add(model)
      console.warn(
        `[AI Config] Unknown model for pricing: ${model} — falling back to ${getFlashModelId()} rates`
      )
    }
  }

  const uncachedInput = Math.max(0, inputTokens - cachedTokens)
  return (
    (uncachedInput / 1_000_000) * rates.input +
    (cachedTokens / 1_000_000) * rates.cacheInput +
    (outputTokens / 1_000_000) * rates.output
  )
}

/** Test seam: keeps the unknown-model warning from leaking between test cases. */
export function resetPricingWarnings() {
  warnedUnknownModels = new Set<string>()
}
