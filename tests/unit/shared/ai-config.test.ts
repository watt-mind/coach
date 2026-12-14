import { describe, expect, it } from 'vitest'
import {
  calculateLlmCost,
  getFlashModelId,
  getProModelId,
  isLegacyGeminiModelId,
  resolveModelId
} from '../../../server/utils/ai-config'

/**
 * Model IDs written before the Ollama cutover still live in the database and in prompt
 * fixtures. Resolution has two jobs: send Ollama a model it knows, and keep repricing of
 * historical usage on the original Gemini rates.
 */
describe('resolveModelId', () => {
  it('maps a legacy Gemini pro model to the configured pro tier model', () => {
    expect(resolveModelId('gemini-3-pro-preview')).toBe(getProModelId())
  })

  it('maps a legacy Gemini flash model to the configured flash tier model', () => {
    expect(resolveModelId('gemini-2.5-flash')).toBe(getFlashModelId())
  })

  it('passes Ollama models through unchanged', () => {
    expect(resolveModelId('deepseek-v4.1-flash')).toBe('deepseek-v4.1-flash')
    expect(resolveModelId('kimi-k3.1-pro')).toBe('kimi-k3.1-pro')
  })

  it('passes unknown model ids through so an admin can pin a new model without a deploy', () => {
    expect(resolveModelId('some-future-model')).toBe('some-future-model')
  })
})

describe('isLegacyGeminiModelId', () => {
  it('recognises Gemini-era IDs', () => {
    expect(isLegacyGeminiModelId('gemini-flash-lite-latest')).toBe(true)
    expect(isLegacyGeminiModelId('gemini-2.5-flash-preview-tts')).toBe(true)
  })

  it('does not treat Ollama model IDs as legacy', () => {
    expect(isLegacyGeminiModelId('gemma4')).toBe(false)
  })
})

describe('calculateLlmCost', () => {
  it('bills Ollama models at their catalogue rates', () => {
    // deepseek-v4.1-flash: $0.30 in / $0.006 cached / $1.20 out per 1M tokens.
    const cost = calculateLlmCost('deepseek-v4.1-flash', 1_000_000, 1_000_000)
    expect(cost).toBeCloseTo(1.5, 6)
  })

  it('bills cached input at the cached rate', () => {
    const cost = calculateLlmCost('deepseek-v4.1-flash', 1_000_000, 0, 1_000_000)
    expect(cost).toBeCloseTo(0.006, 6)
  })

  it('replays historical Gemini usage on the original Gemini rates', () => {
    // gemini-2.5-flash was $0.30 in / $2.50 out per 1M tokens.
    const cost = calculateLlmCost('gemini-2.5-flash', 1_000_000, 1_000_000)
    expect(cost).toBeCloseTo(2.8, 6)
  })

  it('falls back to the flash tier rates for an unknown model', () => {
    const cost = calculateLlmCost('totally-unknown-model', 1_000_000, 0)
    const flashCost = calculateLlmCost(getFlashModelId(), 1_000_000, 0)
    expect(cost).toBe(flashCost)
  })
})
