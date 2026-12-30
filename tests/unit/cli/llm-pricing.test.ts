import { expect, it } from 'vitest'
import { calculateLlmCost } from '../../../server/utils/ai-config'

it('uses historical rates including premium and cached rates before alias fallback', () => {
  expect(calculateLlmCost('gemini-2.5-flash', 1_000_000, 0)).toBeCloseTo(0.3)
  expect(calculateLlmCost('gemini-3-pro-preview', 1_000_000, 1_000_000, 500_000)).toBeCloseTo(20.2)
  expect(calculateLlmCost('gemini-3.1-flash-lite', 1_000_000, 0)).toBeCloseTo(0.25)
  expect(calculateLlmCost('gemini-3.1-flash-lite-preview', 1_000_000, 0)).toBeCloseTo(0.25)
})
