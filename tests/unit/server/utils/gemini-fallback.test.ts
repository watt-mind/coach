import { describe, expect, it } from 'vitest'
import type { ModelMessage } from 'ai'
import { withModelForFiles } from '../../../../server/utils/gemini-fallback'

const settings = {
  model: 'pro' as const,
  modelId: 'gpt-6-luna',
  thinkingBudget: 0,
  thinkingLevel: 'low' as const,
  maxSteps: 10
}

const chatWith = (...mediaTypes: string[]): ModelMessage[] => [
  {
    role: 'user',
    content: [
      { type: 'text', text: 'Look at this' },
      ...mediaTypes.map((mediaType) => ({
        type: 'file' as const,
        data: new URL('https://files.test/one'),
        mediaType
      }))
    ]
  },
  { role: 'assistant', content: 'Nice.' },
  { role: 'user', content: 'And my next session?' }
]

describe('withModelForFiles', () => {
  it.each([[[]], [['image/jpeg']], [['image/png', 'image/webp', 'image/gif']]])(
    'keeps the chosen model for %j',
    (mediaTypes) => {
      expect(withModelForFiles(settings, chatWith(...mediaTypes))).toBe(settings)
    }
  )

  it.each(['video/mp4', 'video/quicktime', 'image/heic', 'image/heif', 'image/avif', 'image/*'])(
    'answers on Gemini while the chat holds %s',
    (mediaType) => {
      expect(withModelForFiles(settings, chatWith('image/jpeg', mediaType))).toEqual({
        ...settings,
        modelId: 'gemini-3-flash-preview'
      })
    }
  )

  it.each([
    ['heic', 'gemini-3-flash-preview'],
    ['jpg', 'gpt-6-luna']
  ])('goes by the extension of the stored file (.%s) when the type says JPEG', (ext, modelId) => {
    const data = `https://files.test/chat/photo.${ext}?X-Goog-Signature=a.b`
    const messages: ModelMessage[] = [
      { role: 'user', content: [{ type: 'file', data, mediaType: 'image/jpeg' }] }
    ]
    expect(withModelForFiles(settings, messages).modelId).toBe(modelId)
  })

  it('leaves a Gemini model as it is', () => {
    const gemini = { ...settings, modelId: 'gemini-helium' }
    expect(withModelForFiles(gemini, chatWith('video/mp4'))).toBe(gemini)
  })
})
