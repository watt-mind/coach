import { describe, expect, it } from 'vitest'
import { enumLabel } from '../../../../app/utils/enum-label'

describe('enumLabel', () => {
  it('turns stored values into sentence case', () => {
    expect(enumLabel('IN_PROGRESS')).toBe('In progress')
    expect(enumLabel('technical')).toBe('Technical')
  })

  it('returns an empty string when there is no value', () => {
    expect(enumLabel(null)).toBe('')
    expect(enumLabel(undefined)).toBe('')
  })
})
