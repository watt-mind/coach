/**
 * Convert a recorded audio blob into the 16-bit PCM WAV that Ollama's
 * `/v1/audio/transcriptions` endpoint accepts (it supports WAV only).
 *
 * The chat composer records with `MediaRecorder`, which produces webm/opus on
 * Chrome/Firefox and mp4/aac on Safari. Both are decodable with
 * `AudioContext.decodeAudioData`, so we decode, downmix to mono, resample to 16 kHz
 * (plenty for speech and small on the wire), and write a canonical 44-byte WAV header.
 */

const TARGET_SAMPLE_RATE = 16_000

export async function audioBlobToWav(
  blob: Blob,
  targetSampleRate: number = TARGET_SAMPLE_RATE
): Promise<Blob> {
  const AudioContextCtor =
    (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext
  if (!AudioContextCtor) {
    throw new Error('Audio decoding is not supported in this browser.')
  }

  const arrayBuffer = await blob.arrayBuffer()
  const context = new AudioContextCtor()

  let decoded: AudioBuffer
  try {
    decoded = await context.decodeAudioData(arrayBuffer)
  } finally {
    // Chrome rejects decodeAudioData on a closed context but tolerates close() after.
    void context.close?.()
  }

  const mono = downmixToMono(decoded)
  const resampled =
    decoded.sampleRate === targetSampleRate
      ? mono
      : resampleLinear(mono, decoded.sampleRate, targetSampleRate)

  return new Blob([encodeWav(resampled, targetSampleRate)], { type: 'audio/wav' })
}

function downmixToMono(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels
  const length = buffer.length

  if (channels === 1) {
    return Float32Array.from(buffer.getChannelData(0))
  }

  const mono = new Float32Array(length)
  for (let channel = 0; channel < channels; channel++) {
    const data = buffer.getChannelData(channel)
    for (let i = 0; i < length; i++) {
      mono[i] = (mono[i] ?? 0) + (data[i] ?? 0) / channels
    }
  }
  return mono
}

function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  const ratio = fromRate / toRate
  const outputLength = Math.max(1, Math.round(input.length / ratio))
  const output = new Float32Array(outputLength)

  for (let i = 0; i < outputLength; i++) {
    const position = i * ratio
    const index = Math.floor(position)
    const next = Math.min(index + 1, input.length - 1)
    const fraction = position - index
    output[i] = input[index]! * (1 - fraction) + input[next]! * fraction
  }

  return output
}

function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const bytesPerSample = 2
  const blockAlign = bytesPerSample
  const dataSize = samples.length * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // format: PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true) // byte rate
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true) // bits per sample
  writeAscii(view, 36, 'data')
  view.setUint32(40, dataSize, true)

  let offset = 44
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]!))
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
    offset += 2
  }

  return buffer
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i))
  }
}
