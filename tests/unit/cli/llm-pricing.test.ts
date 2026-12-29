import { expect, it } from 'vitest'
import { addLlmUsage, calculateLlmCost, describeLlmUsage } from '../../../server/utils/ai-config'

it('uses historical rates including premium and cached rates before alias fallback', () => {
  expect(calculateLlmCost('gemini-2.5-flash', 1_000_000, 0)).toBeCloseTo(0.3)
  expect(calculateLlmCost('gemini-3-pro-preview', 1_000_000, 1_000_000, 500_000)).toBeCloseTo(20.2)
  expect(calculateLlmCost('gemini-3.1-flash-lite', 1_000_000, 0)).toBeCloseTo(0.25)
  expect(calculateLlmCost('gemini-3.1-flash-lite-preview', 1_000_000, 0)).toBeCloseTo(0.25)
})

it('counts thinking and cached tokens once, because the AI SDK includes them in the totals', () => {
  const usage = {
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
    inputTokenDetails: { cacheReadTokens: 400_000, cacheWriteTokens: 100_000 },
    outputTokenDetails: { reasoningTokens: 600_000 }
  }

  const row = describeLlmUsage('gpt-6-luna', usage)
  expect(row).toMatchObject({
    provider: 'azure',
    model: 'gpt-6-luna',
    promptTokens: 1_000_000,
    completionTokens: 1_000_000,
    cachedTokens: 400_000,
    cacheWriteTokens: 100_000,
    reasoningTokens: 600_000,
    totalTokens: 2_000_000
  })
  expect(row.estimatedCost).toBeCloseTo(0.5 * 0.12 + 0.4 * 0.012 + 0.1 * 0.15 + 0.6)
  // Without a price of its own, a cache write is plain input
  expect(calculateLlmCost('gemini-3-flash-preview', 1_000_000, 0, 0, 1_000_000)).toBeCloseTo(0.5)
})

it('logs a failed call without tokens', () => {
  expect(describeLlmUsage('gemini-helium')).toMatchObject({
    provider: 'gemini',
    totalTokens: 0,
    estimatedCost: 0
  })
})

it('adds up the calls of one answer', () => {
  const total = addLlmUsage(
    { inputTokens: 100, outputTokens: 10, inputTokenDetails: { cacheReadTokens: 40 } },
    { inputTokens: 50, outputTokens: 5, outputTokenDetails: { reasoningTokens: 3 } }
  )
  expect(describeLlmUsage('gpt-6-luna', total)).toMatchObject({
    promptTokens: 150,
    completionTokens: 15,
    cachedTokens: 40,
    reasoningTokens: 3
  })
})
