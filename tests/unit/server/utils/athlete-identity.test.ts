import { describe, expect, it } from 'vitest'
import {
  formatAthleteIdentity,
  getPreferredAthleteName
} from '../../../../server/utils/athlete-identity'

describe('athlete identity in prompts (CW-764)', () => {
  it.each([
    [{ name: 'Alex Example', nickname: 'Lex' }, 'Lex'],
    [{ name: 'Alex Example', nickname: ' ' }, 'Alex'],
    [{ name: 'Alex\n Example', nickname: ' "" ' }, 'Alex'],
    [{ name: null, nickname: 'Fast "Lex"\n  Example' }, 'Fast Lex Example'],
    [{ name: null, nickname: null }, 'Athlete'],
    [null, 'Athlete']
  ])('prefers the nickname, then the first name', (athlete, expected) => {
    expect(getPreferredAthleteName(athlete)).toBe(expected)
  })

  it('states the name and that names elsewhere are not the athlete', () => {
    const lines = formatAthleteIdentity({ name: 'Alex Example', nickname: 'Lex' })

    expect(lines).toContain('- Name: Alex Example\n- Nickname: Lex\n')
    expect(lines).toContain('use only "Lex"')
    expect(lines).toContain("are not the athlete's name")
  })

  it('keeps each name on one line and without quotes', () => {
    const lines = formatAthleteIdentity({ name: 'Alex "Lex"\n\tExample', nickname: 'Le"x\r\nEx' })

    expect(lines.split('\n').slice(0, 2)).toEqual([
      '- Name: Alex Lex Example',
      '- Nickname: Lex Ex'
    ])
    expect(lines).toContain('use only "Lex Ex".')
  })

  it('tells the model not to use a name when none is known', () => {
    const lines = formatAthleteIdentity({ name: '', nickname: null })

    expect(lines).toContain('do not address them by name')
    expect(lines).not.toContain('- Name:')
  })
})
