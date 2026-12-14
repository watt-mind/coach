/**
 * Ollama Cloud model catalog shared by the server, the admin UI and the CLI.
 *
 * Keep this file free of `process.env` access: it is bundled into the client for the
 * admin LLM tuning page. Environment overrides live in `server/utils/ai-config.ts`.
 *
 * Pricing is quoted from the per-model pages on ollama.com ("Cost /1M tokens") as of
 * 2026-12. DeepSeek V4.1 Flash is listed with peak and off-peak rates; we record the
 * peak rate so cost tracking never under-reports.
 */

export type AiModelTier = 'flash' | 'pro'

export interface OllamaCloudModel {
  /** Model ID accepted by https://ollama.com/api and https://ollama.com/v1. */
  id: string
  label: string
  /** Which app tier this model belongs to in the admin picker. */
  family: AiModelTier
  contextWindow: string
  capabilities: Array<'text' | 'image' | 'audio' | 'tools' | 'thinking'>
  /** USD per 1M tokens. */
  pricing: {
    input: number
    cachedInput: number
    output: number
  }
}

export const OLLAMA_CLOUD_MODELS: OllamaCloudModel[] = [
  {
    id: 'deepseek-v4.1-flash',
    label: 'DeepSeek V4.1 Flash',
    family: 'flash',
    contextWindow: '1M',
    capabilities: ['text', 'image', 'tools', 'thinking'],
    pricing: { input: 0.3, cachedInput: 0.006, output: 1.2 }
  },
  {
    id: 'kimi-k3.1-pro',
    label: 'Kimi K3.1 Pro',
    family: 'pro',
    contextWindow: '1M',
    capabilities: ['text', 'image', 'tools', 'thinking'],
    pricing: { input: 2.0, cachedInput: 0.2, output: 10.0 }
  },
  {
    id: 'gemma4',
    label: 'Gemma 4 (audio + vision)',
    family: 'flash',
    contextWindow: '256K',
    capabilities: ['text', 'image', 'audio', 'tools', 'thinking'],
    pricing: { input: 0.14, cachedInput: 0.05, output: 0.4 }
  }
]

/** Utility / structured-analysis tier. Overridable with OLLAMA_FLASH_MODEL. */
export const DEFAULT_FLASH_MODEL_ID = 'deepseek-v4.1-flash'

/** Chat / deep-reasoning tier. Overridable with OLLAMA_PRO_MODEL. */
export const DEFAULT_PRO_MODEL_ID = 'deepseek-v4.1-flash'

/** Nutrition photo estimation. Overridable with OLLAMA_VISION_MODEL. */
export const DEFAULT_VISION_MODEL_ID = 'deepseek-v4.1-flash'

/** Voice-note transcription. Overridable with OLLAMA_AUDIO_MODEL. */
export const DEFAULT_AUDIO_MODEL_ID = 'gemma4'

export function findOllamaCloudModel(modelId: string): OllamaCloudModel | undefined {
  return OLLAMA_CLOUD_MODELS.find((model) => model.id === modelId)
}
