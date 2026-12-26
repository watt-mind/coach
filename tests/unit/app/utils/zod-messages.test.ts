import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { isGenericZodMessage, zodMessage } from '../../../../app/utils/zod-messages'

const texts = JSON.parse(readFileSync('app/i18n/en/common.json', 'utf8'))

const first = (schema: z.ZodType, value: unknown) => {
  const t = (key: string) => (key in texts ? key : `missing ${key}`)
  const issue = schema.safeParse(value, { reportInput: true }).error!.issues[0]!
  // The key stands for its text, so a text that is not loaded is told apart below.
  return zodMessage(issue as any, (key) => `[${t(key)}]`)
}

describe('zodMessage', () => {
  it.each([
    [z.number().min(0), -1, 'validation_min'],
    [z.number().gt(0), 0, 'validation_more_than'],
    [z.number().max(10), 11, 'validation_max'],
    [z.number(), 'abc', 'validation_number'],
    [z.number(), undefined, 'validation_required'],
    [z.string().min(1), '', 'validation_required'],
    [z.string().min(3), 'a', 'validation_min_length'],
    [z.string().max(1), 'ab', 'validation_max_length'],
    [z.array(z.string()).min(1), [], 'validation_min_items'],
    [z.string().email(), 'a', 'validation_email'],
    [z.string().url(), 'a', 'validation_url']
  ])('words the check %#', (schema, value, key) => {
    expect(first(schema, value)).toBe(`[${key}]`)
  })

  it('leaves the message of zod when the text is not loaded', () => {
    expect(zodMessage({ code: 'custom' }, (key) => key)).toBeUndefined()
  })
})

describe('isGenericZodMessage', () => {
  it.each([
    'Too small: expected number to be >=0',
    'Expected number, received string',
    'String must contain at least 1 character(s)',
    'Invalid url',
    'Required'
  ])('recognises "%s"', (message) => {
    expect(isGenericZodMessage(message)).toBe(true)
  })

  it.each([
    'Workout not found',
    'Invalid email or invite code',
    'Homepage URL must use http, https, or mailto'
  ])('keeps "%s"', (message) => {
    expect(isGenericZodMessage(message)).toBe(false)
  })
})
