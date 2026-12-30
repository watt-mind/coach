import { describe, expect, it } from 'vitest'
import {
  MODEL_ALIASES,
  MODEL_NAMES,
  PRICING,
  resolveModelId
} from '../../../server/utils/ai-config'

describe('resolveModelId', () => {
  it('maps deprecated gemini-3-pro-preview to gemini-3-flash-preview', () => {
    expect(resolveModelId('gemini-3-pro-preview')).toBe('gemini-3-flash-preview')
  })

  it.each(['gemini-2.5-flash', 'gemini-3.1-flash-lite-preview'])(
    'maps retired %s to the stable gemini-3.1-flash-lite',
    (modelId) => {
      expect(resolveModelId(modelId)).toBe('gemini-3.1-flash-lite')
    }
  )

  it('never uses a retired model as a default or as a replacement', () => {
    for (const modelId of [...Object.values(MODEL_NAMES), ...Object.values(MODEL_ALIASES)]) {
      expect(MODEL_ALIASES).not.toHaveProperty([modelId])
      expect(PRICING).toHaveProperty([modelId])
    }
  })

  it('returns unknown model ids unchanged', () => {
    expect(resolveModelId('gemini-3-flash-preview')).toBe('gemini-3-flash-preview')
  })
})
