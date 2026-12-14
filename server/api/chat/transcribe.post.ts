import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { OLLAMA_PROVIDER_NAME, transcribeAudio } from '../../utils/ai-provider'
import { getAudioModelId } from '../../utils/ai-config'
import { assertQuotaAllowed } from '../../utils/quotas/http'

/**
 * Voice-note transcription.
 *
 * Ollama's `/v1/audio/transcriptions` accepts **WAV only** (docs.ollama.com/api/
 * openai-compatibility), so the browser converts its MediaRecorder output to 16-bit PCM
 * WAV before upload — see `app/utils/audio-wav.ts`. Other containers are rejected here
 * with a message that says so instead of being forwarded and failing upstream with an
 * opaque error.
 */
const VALID_AUDIO_TYPES = new Set(['audio/wav', 'audio/wave', 'audio/x-wav'])

const MAX_AUDIO_SIZE_BYTES = 20 * 1024 * 1024

function normalizeAudioMediaType(mediaType?: string) {
  if (!mediaType) return 'audio/wav'
  return mediaType.split(';')[0]?.trim().toLowerCase() || 'audio/wav'
}

export default defineEventHandler(async (event) => {
  // Session, API key, and OAuth Bearer (mobile PKCE) — same as other chat write APIs.
  const user = await requireAuth(event, ['chat:write'])
  const userId = user.id

  await assertQuotaAllowed(
    userId,
    'chat',
    'Chat quota exceeded. Voice transcription is unavailable until your limit resets.',
    event
  )

  const formData = await readMultipartFormData(event)
  if (!formData?.length) {
    throw createError({ statusCode: 400, message: 'No audio file uploaded' })
  }

  const audio = formData.find((part) => part.name === 'audio')
  if (!audio?.data?.length) {
    throw createError({ statusCode: 400, message: 'Audio file is required' })
  }

  const mediaType = normalizeAudioMediaType(audio.type)
  if (!VALID_AUDIO_TYPES.has(mediaType)) {
    throw createError({
      statusCode: 415,
      message: `Unsupported audio type: ${
        audio.type || mediaType
      }. Transcription accepts WAV audio.`
    })
  }

  if (audio.data.length > MAX_AUDIO_SIZE_BYTES) {
    throw createError({
      statusCode: 400,
      message: 'Audio file too large. Max 20MB.'
    })
  }

  const modelName = getAudioModelId()
  const startedAt = Date.now()

  let transcript: string
  try {
    const result = await transcribeAudio({
      data: new Uint8Array(audio.data),
      mediaType,
      filename: audio.filename || 'dictation.wav',
      modelId: modelName
    })
    transcript = result.text
  } catch (error: any) {
    console.error('[Chat Transcribe] Failed to transcribe audio:', error)
    throw createError({
      statusCode: error?.statusCode || 502,
      message: error?.message || 'Failed to transcribe audio'
    })
  }

  try {
    // Ollama bills transcription per audio minute, not per token, and the endpoint
    // reports no usage object. We still record the call so quota/quality dashboards see
    // it; `estimatedCost` stays null rather than inventing a token count.
    await prisma.llmUsage.create({
      data: {
        userId,
        provider: OLLAMA_PROVIDER_NAME,
        model: modelName,
        modelType: 'flash',
        operation: 'chat_transcription',
        durationMs: Date.now() - startedAt,
        retryCount: 0,
        success: true,
        promptPreview: '[voice note transcription]',
        responsePreview: transcript.substring(0, 500)
      }
    })
  } catch (error) {
    console.error('[Chat Transcribe] Failed to log LLM usage:', error)
  }

  return { transcript }
})
