/**
 * Capabilities that depend on the inference provider.
 *
 * Read-aloud (text-to-speech) was Gemini-only: `POST /api/chat/tts` used
 * `gemini-2.5-flash-preview-tts` with `speechConfig`, and Ollama Cloud currently ships no
 * speech-synthesis model (`/v1/audio/speech` exists, but only local speech models are
 * published — the cloud catalog has audio *input* models such as Gemma 4, not voices).
 *
 * Rather than keep a Gemini dependency alive for one feature, TTS is parked: the UI
 * hides its controls and the endpoint answers 501. Flip this to `true` once an
 * Ollama-compatible voice model is wired up — the settings, presets and playback code
 * are still here.
 */
export const TTS_AVAILABLE = false
