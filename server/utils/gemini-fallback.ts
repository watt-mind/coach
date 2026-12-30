import type { ModelMessage } from 'ai'
import { getModelProvider, MODEL_NAMES } from './ai-config'
import type { LlmOperationSettings } from './ai-operation-settings'
import { normalizeDeclaredMediaType } from './upload-media-type'

export function withGeminiModel(settings: LlmOperationSettings): LlmOperationSettings {
  return { ...settings, modelId: MODEL_NAMES[settings.model] ?? MODEL_NAMES.flash }
}

const GPT_FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const GPT_FILE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif']

/** GPT models refuse videos and can't read HEIC, the format of iPhone photos. */
export function canGptReadFile(mediaType?: string): boolean {
  return GPT_FILE_TYPES.includes(normalizeDeclaredMediaType(mediaType))
}

/**
 * The type of a chat file comes from the browser, which reads it off the file name. An uploaded
 * file is stored under the extension of its real type.
 */
function hasReadableExtension(data: unknown): boolean {
  const url = String(data)
  if (!/^https?:/i.test(url)) return true
  const extension = /\.([a-z0-9]+)$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase()
  return !extension || GPT_FILE_EXTENSIONS.includes(extension)
}

/** Answers on Gemini while the messages hold a file that the chosen model can't read. */
export function withModelForFiles(
  settings: LlmOperationSettings,
  messages: ModelMessage[]
): LlmOperationSettings {
  if (getModelProvider(settings.modelId) === 'gemini') return settings
  const readsAll = messages.every(
    ({ content }) =>
      !Array.isArray(content) ||
      content.every(
        (part) =>
          part.type !== 'file' ||
          (canGptReadFile(part.mediaType) && hasReadableExtension(part.data))
      )
  )
  return readsAll ? settings : withGeminiModel(settings)
}
