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
