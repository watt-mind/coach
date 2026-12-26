import { describe, expect, it } from 'vitest'
import {
  impossibleSportSettings,
  isLthrAboveMaxHr,
  SPORT_SETTING_RANGES,
  type SportSettingField
} from '../../../shared/sport-setting-ranges'
import { findServerMessage } from '../../../shared/server-messages'
import { SPORT_SETTING_ERRORS } from '../../../server/utils/body-range-errors'

describe('impossibleSportSettings', () => {
  it.each([
    [{ ftp: 250, lthr: 170, maxHr: 188, restingHr: 38, warmupTime: 0 }, []],
    [{ ftp: null, lthr: undefined }, []],
    [{ ftp: -200, lthr: -40, maxHr: 999, restingHr: 5 }, ['ftp', 'lthr', 'maxHr', 'restingHr']],
    [{ restingHr: 300, ftp: 0 }, ['ftp', 'restingHr']]
  ])('%j', (entry, fields) => {
    expect(impossibleSportSettings(entry)).toEqual(fields)
  })

  it('leaves stored values alone', () => {
    const stored = { ftp: -200, maxHr: 999 }
    expect(impossibleSportSettings({ ftp: -200, maxHr: 998 }, stored)).toEqual(['maxHr'])
  })
})

describe('isLthrAboveMaxHr', () => {
  it.each([
    [{ lthr: 200, maxHr: 185 }, undefined, true],
    [{ lthr: 185, maxHr: 185 }, undefined, false],
    [{ lthr: 200 }, { lthr: 170, maxHr: 185 }, true],
    [{ maxHr: 160 }, { lthr: 170, maxHr: 185 }, true],
    [{ lthr: 200 }, { lthr: 170, maxHr: null }, false],
    [{ lthr: 200, maxHr: null }, { lthr: 170, maxHr: 185 }, false],
    [{ lthr: 200, maxHr: 185, ftp: 250 }, { lthr: 200, maxHr: 185, ftp: 240 }, false]
  ])('%j on top of %j', (entry, stored, expected) => {
    expect(isLthrAboveMaxHr(entry, stored)).toBe(expected)
  })
})

it('names the limits that are checked, in messages the web app translates', () => {
  for (const [field, { min, max }] of Object.entries(SPORT_SETTING_RANGES)) {
    const message = SPORT_SETTING_ERRORS[field as SportSettingField]
    expect(message).toContain(`between ${min} and ${max}`)
    expect(findServerMessage(message)).not.toBeNull()
  }
})
