export type GeminiModel = 'flash' | 'pro'

/** Model IDs that Google retired, mapped to their replacements. Saved settings can still name them. */
export const MODEL_ALIASES = {
  'gemini-2.5-flash': 'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview': 'gemini-3.1-flash-lite',
  'gemini-3-pro-preview': 'gemini-3-flash-preview'
} as const

export function resolveModelId(modelId: string): string {
  return MODEL_ALIASES[modelId as keyof typeof MODEL_ALIASES] ?? modelId
}

export const MODEL_NAMES = {
  flash: 'gemini-3.1-flash-lite',
  pro: 'gemini-3-flash-preview'
} as const

export const MODEL_LIST = [
  {
    group: 'Gemini 3.0',
    label: 'Gemini 3.0 Flash (Preview)',
    id: 'gemini-3-flash-preview',
    version: '3.0'
  },
  {
    group: 'Gemini 3.0',
    label: 'Gemini 3.0 Pro (Preview)',
    id: 'gemini-3-pro-preview',
    version: '3.0'
  },
  {
    group: 'Gemini 2.5',
    label: 'Gemini 2.5 Flash',
    id: 'gemini-2.5-flash',
    version: '2.5'
  },
  {
    group: 'Gemini 2.5',
    label: 'Gemini 2.5 Flash Lite',
    id: 'gemini-2.5-flash-lite-preview-09-2025',
    version: '2.5'
  },
  {
    group: 'Gemini 3.1',
    label: 'Gemini 3.1 Flash Lite',
    id: 'gemini-3.1-flash-lite',
    version: '3.1'
  },
  {
    group: 'Gemini 2.5',
    label: 'Gemini 2.5 Pro (Latest)',
    id: 'gemini-pro-latest',
    version: '2.5'
  }
] as const

/** List prices in USD per million tokens. */
export const PRICING = {
  'gpt-6-luna': {
    // Azure, EU data zone, short context
    threshold: 1_000_000_000,
    base: { input: 0.12, output: 0.6, cacheInput: 0.012, cacheWrite: 0.15 },
    premium: { input: 0.12, output: 0.6, cacheInput: 0.012, cacheWrite: 0.15 },
    cacheStorage: 0
  },
  'gemini-helium': {
    // Google bills cache writes from 12 January 2027
    threshold: 1_000_000_000,
    base: { input: 1.5, output: 7.5, cacheInput: 0.075, cacheWrite: 1.875 },
    premium: { input: 1.5, output: 7.5, cacheInput: 0.075, cacheWrite: 1.875 },
    cacheStorage: 0
  },
  'gemini-3.5-flash-lite': {
    threshold: 1_000_000_000,
    base: { input: 0.3, output: 2.5, cacheInput: 0.03 },
    premium: { input: 0.3, output: 2.5, cacheInput: 0.03 },
    cacheStorage: 1.0
  },
  'gemini-2.5-flash-preview-tts': {
    threshold: 1_000_000_000,
    base: { input: 0.5, output: 10.0, cacheInput: 0.05 },
    premium: { input: 0.5, output: 10.0, cacheInput: 0.05 },
    cacheStorage: 1.0
  },
  'gemini-3-flash-preview': {
    // Mapped to Gemini 3.0 Flash
    threshold: 1_000_000_000,
    base: { input: 0.5, output: 3.0, cacheInput: 0.05 },
    premium: { input: 0.5, output: 3.0, cacheInput: 0.05 },
    cacheStorage: 1.0 // $1.00 / 1M tokens / hour
  },
  'gemini-3-pro-preview': {
    threshold: 200_000,
    base: { input: 2, output: 12.0, cacheInput: 0.2 },
    premium: { input: 4, output: 18.0, cacheInput: 0.4 },
    cacheStorage: 4.5 // $4.50 / 1M tokens / hour
  },
  'gemini-2.5-flash': {
    threshold: 1_000_000_000,
    base: { input: 0.3, output: 2.5, cacheInput: 0.03 },
    premium: { input: 0.3, output: 2.5, cacheInput: 0.03 },
    cacheStorage: 1.0
  },
  'gemini-pro-latest': {
    // Mapped to Gemini 2.5 Pro
    threshold: 200_000,
    base: { input: 1.25, output: 10.0, cacheInput: 0.125 },
    premium: { input: 2.5, output: 15.0, cacheInput: 0.25 },
    cacheStorage: 4.5
  },
  'gemini-flash-latest': {
    // Legacy alias kept for backwards compatibility
    threshold: 1_000_000_000,
    base: { input: 0.3, output: 2.5, cacheInput: 0.03 },
    premium: { input: 0.3, output: 2.5, cacheInput: 0.03 },
    cacheStorage: 1.0
  },
  'gemini-flash-lite-latest': {
    // Follows Google's newest Flash-Lite, priced as 3.5
    threshold: 1_000_000_000,
    base: { input: 0.3, output: 2.5, cacheInput: 0.03 },
    premium: { input: 0.3, output: 2.5, cacheInput: 0.03 },
    cacheStorage: 1.0
  },
  'gemini-2.5-flash-lite-preview-09-2025': {
    threshold: 1_000_000_000,
    base: { input: 0.1, output: 0.4, cacheInput: 0.01 },
    premium: { input: 0.1, output: 0.4, cacheInput: 0.01 },
    cacheStorage: 1.0
  },
  'gemini-3.1-flash-lite': {
    threshold: 1_000_000_000,
    base: { input: 0.25, output: 1.5, cacheInput: 0.025 },
    premium: { input: 0.25, output: 1.5, cacheInput: 0.025 },
    cacheStorage: 1.0
  }
} as const

/** Token counts as the AI SDK reports them. */
export type LlmTokenUsage = {
  inputTokens?: number
  outputTokens?: number
  inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number }
  outputTokenDetails?: { reasoningTokens?: number }
}

/** The tokens of two model calls that belong to one answer. */
export function addLlmUsage(a?: LlmTokenUsage | null, b?: LlmTokenUsage | null): LlmTokenUsage {
  const sum = (read: (usage?: LlmTokenUsage | null) => number | undefined) =>
    (read(a) || 0) + (read(b) || 0)
  return {
    inputTokens: sum((usage) => usage?.inputTokens),
    outputTokens: sum((usage) => usage?.outputTokens),
    inputTokenDetails: {
      cacheReadTokens: sum((usage) => usage?.inputTokenDetails?.cacheReadTokens),
      cacheWriteTokens: sum((usage) => usage?.inputTokenDetails?.cacheWriteTokens)
    },
    outputTokenDetails: {
      reasoningTokens: sum((usage) => usage?.outputTokenDetails?.reasoningTokens)
    }
  }
}

/** The company that runs the model and bills its use, as stored in `LlmUsage.provider`. */
export function getModelProvider(modelId: string): 'azure' | 'gemini' {
  return modelId.startsWith('gpt-') ? 'azure' : 'gemini'
}

/**
 * The columns of an `LlmUsage` row that describe the model, its tokens and their cost. The AI SDK
 * includes the thinking in `outputTokens` and the cache in `inputTokens`, so `reasoningTokens`,
 * `cachedTokens` and `cacheWriteTokens` are parts of the totals and never added to them.
 */
export function describeLlmUsage(model: string, usage?: LlmTokenUsage | null) {
  const promptTokens = usage?.inputTokens || 0
  const completionTokens = usage?.outputTokens || 0
  const cachedTokens = usage?.inputTokenDetails?.cacheReadTokens || 0
  const cacheWriteTokens = usage?.inputTokenDetails?.cacheWriteTokens || 0

  return {
    provider: getModelProvider(model),
    model,
    promptTokens,
    completionTokens,
    cachedTokens,
    cacheWriteTokens,
    reasoningTokens: usage?.outputTokenDetails?.reasoningTokens || 0,
    totalTokens: promptTokens + completionTokens,
    estimatedCost: calculateLlmCost(
      model,
      promptTokens,
      completionTokens,
      cachedTokens,
      cacheWriteTokens
    )
  }
}

type ModelRates = { input: number; output: number; cacheInput: number; cacheWrite?: number }

/**
 * Cost in USD of one model call at list prices. `inputTokens` includes the cached and the
 * cache-write tokens, `outputTokens` includes the thinking.
 */
export function calculateLlmCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number = 0,
  cacheWriteTokens: number = 0
): number {
  let config =
    PRICING[model as keyof typeof PRICING] ?? PRICING[resolveModelId(model) as keyof typeof PRICING]

  if (!config) {
    console.warn(`[AI Config] Unknown model for pricing: ${model}`)
    // The dearest price in use, so that a missing entry shows up in the cost report.
    config = PRICING['gemini-helium']
  }

  // Google pricing tier is usually determined by the length of the prompt (input tokens)
  const rates: ModelRates = inputTokens > config.threshold ? config.premium : config.base
  const plainInput = Math.max(0, inputTokens - cachedTokens - cacheWriteTokens)

  return (
    (plainInput * rates.input +
      cachedTokens * rates.cacheInput +
      cacheWriteTokens * (rates.cacheWrite ?? rates.input) +
      outputTokens * rates.output) /
    1_000_000
  )
}
