import { expect, it } from 'vitest'
import { aiLanguageItems } from '../../../../app/utils/ai-languages'

it('names the AI languages in the language of the reader', () => {
  const items = aiLanguageItems('hu')
  expect(items.find((item) => item.value === 'German')?.label).toBe('Német')
  expect(items.map((item) => item.label)).toEqual(
    items.map((item) => item.label).sort((a, b) => a.localeCompare(b, 'hu'))
  )
})

it('keeps a stored language that is not in the list', () => {
  expect(aiLanguageItems('en', 'Klingon')).toContainEqual({ value: 'Klingon', label: 'Klingon' })
  expect(aiLanguageItems('en', 'German')).toHaveLength(aiLanguageItems('en').length)
})
