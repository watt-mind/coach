import { describe, expect, it } from 'vitest'
import { requiredFieldErrors } from '../../../app/utils/requiredFieldErrors'

const text = { required: 'empty', email: 'not an address' }

describe('requiredFieldErrors', () => {
  it('names each empty field, in the order of the form', () => {
    expect(requiredFieldErrors({ email: ' ', message: '' }, ['email', 'message'], text)).toEqual([
      { name: 'email', message: 'empty' },
      { name: 'message', message: 'empty' }
    ])
  })

  it('rejects an email that cannot be an address and accepts one that can', () => {
    expect(requiredFieldErrors({ email: 'me@home' }, ['email'], text)).toEqual([
      { name: 'email', message: 'not an address' }
    ])
    expect(requiredFieldErrors({ email: 'me@example.com ' }, ['email'], text)).toEqual([])
  })
})
