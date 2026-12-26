import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The lists and dialogs opened from these dialogs have no z-index of their own, so one set on the
// dialog puts them behind its overlay.
describe.each(['FoodItemModal', 'FoodAiModal'])('%s', (name) => {
  it('does not raise itself above its own dropdowns', () => {
    const source = readFileSync(
      resolve(__dirname, `../../../../app/components/nutrition/${name}.vue`),
      'utf8'
    )
    expect(source).not.toMatch(/z-\[\d{4}\]/)
  })
})
