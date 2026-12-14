import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { getAudioModelId, type AiModelTier, resolveTierModelId } from './ai-config'

/**
 * Ollama Cloud inference.
 *
 * We talk to the OpenAI-compatible surface (`https://ollama.com/v1`) because the AI SDK
 * has first-party support for it, and the native `/api` surface has no SDK we depend on.
 * Two consequences shape the call sites:
 *
 *  - **No structured outputs.** Ollama's docs state cloud models do not support
 *    structured outputs (`docs.ollama.com/cloud`), so schema-enforced generation is
 *    prompt + parse + validate, implemented in `server/utils/llm.ts`.
 *  - **No thinking controls.** Gemini's `thinkingConfig` provider options do not exist on
 *    this surface; reasoning models emit reasoning on their own. Nothing here sends them.
 *
 * The API key is read lazily so importing this module in tests or at build time never
 * throws when OLLAMA_API_KEY is absent.
 */

export const OLLAMA_PROVIDER_NAME = 'ollama'

const DEFAULT_BASE_URL = 'https://ollama.com'

export function getOllamaBaseUrl(): string {
  const raw = process.env.OLLAMA_BASE_URL?.trim() || DEFAULT_BASE_URL
  return raw.replace(/\/+$/, '')
}

export function getOllamaOpenAIBaseUrl(): string {
  const base = getOllamaBaseUrl()
  return base.endsWith('/v1') ? base : `${base}/v1`
}

export function getOllamaApiKey(): string | undefined {
  return process.env.OLLAMA_API_KEY?.trim() || undefined
}

export function requireOllamaApiKey(): string {
  const apiKey = getOllamaApiKey()
  if (!apiKey) {
    throw new Error(
      'OLLAMA_API_KEY is not set. Create a key at https://ollama.com/settings/keys and add it to .env.'
    )
  }
  return apiKey
}

type CachedProvider = {
  baseURL: string
  apiKey: string
  provider: ReturnType<typeof createOpenAICompatible>
}

let cachedProvider: CachedProvider | null = null

export function getOllamaProvider() {
  const baseURL = getOllamaOpenAIBaseUrl()
  const apiKey = requireOllamaApiKey()

  if (cachedProvider && cachedProvider.baseURL === baseURL && cachedProvider.apiKey === apiKey) {
    return cachedProvider.provider
  }

  const provider = createOpenAICompatible({
    name: OLLAMA_PROVIDER_NAME,
    baseURL,
    apiKey,
    // Ollama Cloud ignores/does not support response_format json_schema; structured
    // generation is handled by prompt + validate in server/utils/llm.ts.
    supportsStructuredOutputs: false,
    includeUsage: true
  })

  cachedProvider = { baseURL, apiKey, provider }
  return provider
}

/** Language model for an explicit Ollama Cloud model ID. */
export function getOllamaModel(modelId: string) {
  const id = modelId.trim()
  if (!id) {
    throw new Error('getOllamaModel requires a model ID')
  }
  return getOllamaProvider().chatModel(id)
}

/** Language model for a user-facing tier (`flash` / `pro`). */
export function getTierModel(tier: AiModelTier) {
  return getOllamaModel(resolveTierModelId(tier))
}

export interface TranscriptionResult {
  text: string
  model: string
  durationMs: number
}

/**
 * Transcribe an audio file through Ollama's OpenAI-compatible
 * `/v1/audio/transcriptions` endpoint. Ollama documents WAV input for audio-capable
 * models (Gemma 4 in the cloud catalog); other containers are passed through and may be
 * rejected upstream.
 */
export async function transcribeAudio(params: {
  data: Uint8Array
  mediaType: string
  filename?: string
  modelId?: string
  timeoutMs?: number
}): Promise<TranscriptionResult> {
  const apiKey = requireOllamaApiKey()
  const model = params.modelId?.trim() || getAudioModelId()
  const startedAt = Date.now()

  const form = new FormData()
  form.append('model', model)
  form.append('response_format', 'text')
  // Copy into a fresh ArrayBuffer so the Blob part is not a view over SharedArrayBuffer.
  const bytes = new Uint8Array(params.data.byteLength)
  bytes.set(params.data)
  form.append(
    'file',
    new Blob([bytes.buffer], { type: params.mediaType }),
    params.filename || 'dictation'
  )

  const response = await fetch(`${getOllamaOpenAIBaseUrl()}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(params.timeoutMs ?? 240_000)
  })

  const raw = await response.text()

  if (!response.ok) {
    throw new Error(
      `Ollama transcription failed (${response.status} ${response.statusText}): ${raw.slice(0, 500)}`
    )
  }

  // response_format=text returns a bare transcript; tolerate a JSON envelope too.
  let text = raw.trim()
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text)
      text = String(parsed.text ?? parsed.transcript ?? '').trim()
    } catch {
      // Keep the raw body.
    }
  }

  if (!text) {
    throw new Error('Ollama returned an empty transcript')
  }

  return { text, model, durationMs: Date.now() - startedAt }
}
