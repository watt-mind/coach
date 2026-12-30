import type { ModelMessage } from 'ai'
import { getModelProvider, MODEL_NAMES } from './ai-config'
import type { LlmOperationSettings } from './ai-operation-settings'
import { normalizeDeclaredMediaType } from './upload-media-type'

export function withGeminiModel(settings: LlmOperationSettings): LlmOperationSettings {
  return { ...settings, modelId: MODEL_NAMES[settings.model] ?? MODEL_NAMES.flash }
}

const GPT_FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

/** GPT models refuse videos and can't read HEIC, the format of iPhone photos. */
export function canGptReadFile(mediaType?: string): boolean {
  return GPT_FILE_TYPES.includes(normalizeDeclaredMediaType(mediaType))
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
      content.every((part) => part.type !== 'file' || canGptReadFile(part.mediaType))
  )
  return readsAll ? settings : withGeminiModel(settings)
}
