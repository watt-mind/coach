import { TTS_AVAILABLE } from '../../../shared/ai-features'

/**
 * Read-aloud is parked: see `shared/ai-features.ts`.
 *
 * The Gemini implementation (direct `generativelanguage.googleapis.com` REST call with
 * `speechConfig.prebuiltVoiceConfig`, 30 voices, raw PCM wrapped into WAV) was deleted
 * with the rest of the Gemini integration. The route and its contract stay so clients
 * get an explicit, non-retryable answer instead of a 404.
 */
export default defineEventHandler((event) => {
  if (TTS_AVAILABLE) {
    // Unreachable until a voice model is wired up; keeps the reason discoverable.
    throw createError({
      statusCode: 501,
      message: 'Text-to-speech is enabled but no speech provider is configured.'
    })
  }

  setHeader(event, 'Cache-Control', 'no-store')
  throw createError({
    statusCode: 501,
    message:
      'Read-aloud is temporarily unavailable while the app moves to Ollama for inference. It will return in a follow-up.'
  })
})
