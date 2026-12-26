export type GeminiModel = 'flash' | 'pro'

/** Deprecated model IDs mapped to their current replacements. */
export const MODEL_ALIASES = {
  'gemini-2.5-flash': 'gemini-3.1-flash-lite-preview',
  'gemini-3.1-flash-lite': 'gemini-3.1-flash-lite-preview',
  'gemini-3-pro-preview': 'gemini-3-flash-preview'
} as const

export function resolveModelId(modelId: string): string {
  return MODEL_ALIASES[modelId as keyof typeof MODEL_ALIASES] ?? modelId
}

export const MODEL_NAMES = {
  flash: 'gemini-3.1-flash-lite-preview',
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
    label: 'Gemini 3.1 Flash Lite (Preview)',
    id: 'gemini-3.1-flash-lite-preview',
    version: '3.1'
  },
  {
    group: 'Gemini 2.5',
    label: 'Gemini 2.5 Pro (Latest)',
    id: 'gemini-pro-latest',
    version: '2.5'
  }
] as const

export const PRICING = {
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
    threshold: 1_000_000_000,
    base: { input: 0.1, output: 0.4, cacheInput: 0.01 },
    premium: { input: 0.1, output: 0.4, cacheInput: 0.01 },
    cacheStorage: 1.0
  },
  'gemini-2.5-flash-lite-preview-09-2025': {
    threshold: 1_000_000_000,
    base: { input: 0.1, output: 0.4, cacheInput: 0.01 },
    premium: { input: 0.1, output: 0.4, cacheInput: 0.01 },
    cacheStorage: 1.0
  },
  'gemini-3.1-flash-lite-preview': {
    threshold: 1_000_000_000,
    base: { input: 0.25, output: 1.5, cacheInput: 0.025 },
    premium: { input: 0.25, output: 1.5, cacheInput: 0.025 },
    cacheStorage: 1.0
  }
} as const

/**
 * Calculate cost in USD for a Gemini API call, taking into account tiered pricing
 * based on the token context window threshold.
 *
 * Supports cached tokens with explicit rates.
 */
export function calculateLlmCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number = 0
): number {
  const config =
    PRICING[model as keyof typeof PRICING] ?? PRICING[resolveModelId(model) as keyof typeof PRICING]

  if (!config) {
    console.warn(`[AI Config] Unknown model for pricing: ${model}`)
    // Fallback to basic flash pricing if unknown (using 25% for cached if rate unknown)
    const uncachedInput = Math.max(0, inputTokens - cachedTokens)
    return (
      (uncachedInput / 1_000_000) * 0.1 +
      (cachedTokens / 1_000_000) * 0.025 +
      (outputTokens / 1_000_000) * 0.4
    )
  }

  // Google pricing tier is usually determined by the length of the prompt (input tokens)
  const isPremium = inputTokens > config.threshold
  const rates = isPremium ? config.premium : config.base

  const uncachedInput = Math.max(0, inputTokens - cachedTokens)
  const inputCost = (uncachedInput / 1_000_000) * rates.input

  // Use explicit cacheInput rate if available
  const cacheRate = (rates as any).cacheInput || rates.input * 0.25
  const cachedCost = (cachedTokens / 1_000_000) * cacheRate

  const outputCost = (outputTokens / 1_000_000) * rates.output

  return inputCost + cachedCost + outputCost
}
