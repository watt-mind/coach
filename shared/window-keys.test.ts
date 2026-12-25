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
      ['नाश्ता', 'भोजन'],
      ['朝食1', '昼食1'],
      ['Завтрак 1', 'Перекус 1'],
      ['Meal 朝食', 'Meal 昼食']
    ])('tells %s from %s', (one, other) => {
      expect(slugifySlot(one)).not.toBe(slugifySlot(other))
      expect(slugifySlot(` ${one}!`)).toBe(slugifySlot(one))
    })

    it('keeps the stored key of a name in Latin script', () => {
      expect(slugifySlot('Kisétkezés')).toBe('kis-tkez-s')
      expect(slugifySlot('Snack 1')).toBe('snack-1')
    })

    it('builds the key from all letters and digits of a name in another script', () => {
      expect(slugifySlot('朝食 1')).toBe('朝食-1')
      expect(slugifySlot('朝食１')).toBe('朝食1')
      expect(slugifySlot('朝食☕️')).toBe('朝食')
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

    const numbered = { windowType: 'DAILY_BASE:1', scheduledAt: '2026-07-13T07:00:00.000Z' }
    expect(isMealOfFormerSlotKey(numbered, slot('朝食1', '2026-07-13T07:00:00.000Z'))).toBe(true)

    const second = { windowType: 'DAILY_BASE:slot#2', scheduledAt: '2026-07-13T12:00:00.000Z' }
    expect(isMealOfFormerSlotKey(second, slot('昼食', '2026-07-13T12:00:00.000Z'))).toBe(true)
  })

  it('finds a meal under the former key after its slot moved, if no other slot shared the key', () => {
    const meal = { windowType: 'DAILY_BASE:slot', scheduledAt: '2026-07-13T07:00:00.000Z' }
    const breakfast = {
      type: 'DAILY_BASE',
      slotName: '朝食',
      startTime: '2026-07-13T08:00:00.000Z'
    }
    const lunch = { type: 'DAILY_BASE', slotName: '昼食', startTime: '2026-07-13T12:00:00.000Z' }
    expect(isMealOfFormerSlotKey(meal, breakfast, [breakfast])).toBe(true)
    expect(isMealOfFormerSlotKey(meal, breakfast, [breakfast, lunch])).toBe(false)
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
