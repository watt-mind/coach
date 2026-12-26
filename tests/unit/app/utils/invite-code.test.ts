import { describe, expect, it } from 'vitest'
import { extractInviteCode } from '../../../../app/utils/invite-code'

describe('extractInviteCode', () => {
  it('keeps every character of a code pasted with spaces', () => {
    expect(extractInviteCode(' ab12cd34ef ')).toBe('AB12CD34EF')
    expect(extractInviteCode('AB12 CD34 EF')).toBe('AB12CD34EF')
  })

  it('takes the code from a join link', () => {
    expect(extractInviteCode('https://coachwatts.com/join/ab12cd34ef?x=1')).toBe('AB12CD34EF')
  })
})
