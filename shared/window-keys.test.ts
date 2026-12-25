import { describe, expect, it } from 'vitest'
import {
  dailyBaseWindowKey,
  isMealOfFormerSlotKey,
  resolveWindowKey,
  slugifySlot
} from './window-keys'

describe('window-keys', () => {
  describe('slugifySlot', () => {
    it('strips leading and trailing punctuation the same way for every caller', () => {
      // The drifted copies produced 'lunch-' here, which unlinked stored meals.
      expect(slugifySlot('Lunch!')).toBe('lunch')
      expect(slugifySlot('  Snack  ')).toBe('snack')
      expect(slugifySlot('Post ride ')).toBe('post-ride')
    })

    it.each([
      ['朝食', '昼食'],
      ['早餐', '午餐'],
      ['Завтрак', 'Обед'],
      ['नाश्ता', 'भोजन']
    ])('tells %s from %s', (one, other) => {
      expect(slugifySlot(one)).not.toBe(slugifySlot(other))
      expect(slugifySlot(` ${one}!`)).toBe(slugifySlot(one))
    })

    it('keeps the stored key of a name with Latin letters or digits', () => {
      expect(slugifySlot('Kisétkezés')).toBe('kis-tkez-s')
      expect(slugifySlot('朝食 1')).toBe('1')
    })

    it('falls back to a usable slug for names with no usable characters', () => {
      expect(slugifySlot('!!!')).toBe('slot')
      expect(slugifySlot('☕️')).toBe('slot')
      expect(slugifySlot('')).toBe('slot')
    })
  })

  describe('dailyBaseWindowKey', () => {
    it('derives slot-specific keys', () => {
      expect(dailyBaseWindowKey('Breakfast')).toBe('DAILY_BASE:breakfast')
    })

    it('keeps the legacy bare key when no slot name exists', () => {
      expect(dailyBaseWindowKey('')).toBe('DAILY_BASE')
      expect(dailyBaseWindowKey(undefined)).toBe('DAILY_BASE')
    })
  })

  it('finds a meal saved under the fallback key by the time of its slot', () => {
    const slot = (slotName: string, startTime: string) => ({
      type: 'DAILY_BASE',
      slotName,
      startTime
    })
    const meal = { windowType: 'DAILY_BASE:slot', scheduledAt: '2026-07-13T07:00:00.000Z' }
    expect(isMealOfFormerSlotKey(meal, slot('朝食', '2026-07-13T07:00:00.000Z'))).toBe(true)
    expect(isMealOfFormerSlotKey(meal, slot('昼食', '2026-07-13T12:00:00.000Z'))).toBe(false)
    expect(isMealOfFormerSlotKey(meal, slot('Lunch', '2026-07-13T07:00:00.000Z'))).toBe(false)
  })

  describe('resolveWindowKey', () => {
    it('prefers an explicit window key', () => {
      expect(resolveWindowKey({ type: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#2' })).toBe(
        'PRE_WORKOUT#2'
      )
    })

    it('derives DAILY_BASE keys from slot name or label', () => {
      expect(resolveWindowKey({ type: 'DAILY_BASE', slotName: 'Snack' })).toBe('DAILY_BASE:snack')
      expect(resolveWindowKey({ type: 'DAILY_BASE', label: 'Lunch!' })).toBe('DAILY_BASE:lunch')
    })

    it('treats keyless typed windows as the first of their type', () => {
      expect(resolveWindowKey({ type: 'PRE_WORKOUT' })).toBe('PRE_WORKOUT#1')
    })

    it('is defensive about empty input', () => {
      expect(resolveWindowKey(null)).toBe('')
      expect(resolveWindowKey({})).toBe('')
    })
  })
})
