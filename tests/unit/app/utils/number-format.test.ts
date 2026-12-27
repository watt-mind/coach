import { afterEach, describe, expect, it } from 'vitest'
import { loadDateLocale, setDateLanguageSource } from '../../../../app/utils/date-locale'
import { formatNumber, parseNumberInput } from '../../../../app/utils/number-format'

describe('formatNumber', () => {
  afterEach(() => setDateLanguageSource(() => 'en'))

  it.each([
    ['en', '1,234.5'],
    ['de', '1.234,5'],
    ['fr', '1 234,5'],
    ['hu', '1234,5'],
    ['ja', '1,234.5']
  ])('writes a number the %s way', async (language, text) => {
    await loadDateLocale(language)
    setDateLanguageSource(() => language)
    expect(formatNumber(1234.5, 1).replace(/\s/g, ' ')).toBe(text)
  })

  it('keeps the digits asked for, or drops trailing zeros', () => {
    setDateLanguageSource(() => 'en')
    expect(formatNumber(8, 1)).toBe('8.0')
    expect(formatNumber(8, 1, { trimZeros: true })).toBe('8')
    expect(formatNumber('7.25', 1)).toBe('7.3')
    expect(formatNumber(-0.3)).toBe('0')
    expect(formatNumber(-5)).toBe('-5')
  })

  it.each([
    ['en', '1,500', '1.500'],
    ['ja', '1,500', '1.500'],
    ['de', '1.500', '1,500'],
    ['fr', '1.500', '1,500'],
    ['hu', '1.500', '1,500'],
    ['es', '1.500', '1,500']
  ])(
    'uses the %s decimal separator when there are three trailing digits',
    async (language, grouped, fraction) => {
      await loadDateLocale(language)
      setDateLanguageSource(() => language)
      expect(parseNumberInput(grouped)).toBe(1500)
      expect(parseNumberInput(fraction)).toBe(1.5)
      expect(parseNumberInput('0.500')).toBe(0.5)
      expect(parseNumberInput('0,500')).toBe(0.5)
      expect(parseNumberInput(1.234)).toBe(1.234)
      expect(parseNumberInput(formatNumber(1.234, 3))).toBe(1.234)
      expect(parseNumberInput('72.53')).toBe(72.53)
    }
  )
  it('shows a dash when there is no number', () => {
    expect(formatNumber(null)).toBe('–')
    expect(formatNumber(undefined, 1)).toBe('–')
  })
})

it.each(['1.234,5', '1,234.5', '1 234,5', '1 234,5', '1234.5'])(
  'parses %s as a decimal input',
  (text) => {
    expect(parseNumberInput(text)).toBe(1234.5)
  }
)
it('distinguishes cleared fields from invalid and zero values', () => {
  expect(parseNumberInput(' ')).toBeNull()
  expect(parseNumberInput('0,0')).toBe(0)
  expect(parseNumberInput('1,2.3')).toBeNaN()
  expect(parseNumberInput('-0,2')).toBe(-0.2)
})

it.each([
  ['７２，５', 72.5],
  ['１．２３４，５', 1234.5],
  ['−０．９', -0.9],
  ['−0,5', -0.5]
] as const)('normalizes %s before parsing', (text, expected) => {
  expect(parseNumberInput(text)).toBe(expected)
})
