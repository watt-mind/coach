import { describe, it, expect } from 'vitest'
import { performCalculation } from './math-tools'

describe('Math Tools', () => {
  describe('performCalculation', () => {
    it('evaluates simple addition', async () => {
      const result = await performCalculation({ expression: '2 + 2' })
      expect(result.result).toBe(4)
    })

    it('evaluates complex expressions with precedence', async () => {
      const result = await performCalculation({ expression: '(10 + 5) * 2 / 3' })
      expect(result.result).toBe(10)
    })

    it('supports power operator ^', async () => {
      const result = await performCalculation({ expression: '2 ^ 3' })
      expect(result.result).toBe(8)
    })

    it('supports Math functions', async () => {
      const result = await performCalculation({ expression: 'sqrt(144) + abs(-10)' })
      expect(result.result).toBe(22)
    })

    it('supports Math constants', async () => {
      const result = await performCalculation({ expression: 'PI' })
      expect(result.result).toBeCloseTo(Math.PI)
    })

    it.each([
      ['2 ^ 3 ^ 2', 512],
      ['2 ** -1', 0.5],
      ['-2 ^ 2', -4],
      ['10 - 4 - 3', 3],
      ['7 % 4 * 2', 6],
      ['300 * -.5', -150],
      ['1.5e3 / 2', 750],
      ['Math.max(1, sqrt(16), 3) - min(2, 5)', 2],
      ['round(75 * Math.PI)', 236]
    ])('evaluates %s', async (expression, expected) => {
      expect(await performCalculation({ expression })).toEqual({ expression, result: expected })
    })

    it.each([
      'alert(1)',
      'process',
      'constructor',
      'abs.name',
      'abs.constructor(1)',
      'Math.constructor',
      '(1).toFixed(2)',
      'E=1',
      '1;2',
      '"a"',
      '1 2',
      '2,500 * 2',
      'abs',
      '()',
      ' '
    ])('evaluates arithmetic only, so %j is an error', async (expression) => {
      const result = await performCalculation({ expression })
      expect(result).toEqual({
        error: 'Failed to evaluate expression',
        message: expect.any(String)
      })
    })

    it('handles division by zero', async () => {
      const result = await performCalculation({ expression: '10 / 0' })
      expect(result.result).toBe('Infinity')
      expect(result.note).toBeDefined()
    })

    it('handles invalid syntax', async () => {
      const result = await performCalculation({ expression: '10 + (5' })
      expect(result.error).toBeDefined()
      expect(result.message).toBeDefined()
    })
  })
})
