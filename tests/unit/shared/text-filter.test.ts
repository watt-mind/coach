import { expect, it } from 'vitest'
import { sportSearchFilter } from '../../../shared/sport-family'
import { containsText, escapeLike } from '../../../shared/text-filter'

it('escapes what a LIKE pattern would read as a wildcard', () => {
  expect(escapeLike('Run_A 100% a\\b')).toBe('Run\\_A 100\\% a\\\\b')
  expect(containsText('Run_A')).toEqual({ contains: 'Run\\_A', mode: 'insensitive' })
  expect(sportSearchFilter('%')).toMatchObject({ type: { contains: '\\%' } })
})
