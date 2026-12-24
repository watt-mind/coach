import { describe, expect, it } from 'vitest'
import analytics from '../../../app/i18n/en/analytics.json'
import { PRESET_TEXT_KEYS } from '../../../app/utils/preset-text'

describe('preset texts', () => {
  it('keeps the English translation of every preset text equal to the preset', () => {
    const messages: Record<string, unknown> = analytics
    const differing = [...PRESET_TEXT_KEYS].filter(([english, key]) => messages[key] !== english)

    expect(PRESET_TEXT_KEYS.size).toBeGreaterThan(0)
    expect(differing).toEqual([])
  })
})
