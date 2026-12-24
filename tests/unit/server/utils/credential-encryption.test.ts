import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  decryptCredential,
  encryptCredential
} from '../../../../server/utils/credential-encryption'

const flip = (value: string, part: number) => {
  const parts = value.split(':')
  const bytes = Buffer.from(parts[part]!, 'base64')
  bytes[0]! ^= 1
  parts[part] = bytes.toString('base64')
  return parts.join(':')
}

describe('credential encryption', () => {
  beforeEach(() => {
    vi.stubEnv('INTEGRATION_ENCRYPTION_KEY', 'key-one')
    vi.stubEnv('INTERNAL_API_TOKEN', 'internal')
    vi.stubEnv('NODE_ENV', 'production')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('round-trips and never repeats its output', () => {
    const first = encryptCredential('pässword:1')
    const second = encryptCredential('pässword:1')
    expect(first).toMatch(/^enc:v1:[^:]+:[^:]+:[^:]+$/)
    expect(first).not.toBe(second)
    expect(decryptCredential(first)).toBe('pässword:1')
    expect(decryptCredential(second)).toBe('pässword:1')
  })

  it.each([
    ['iv', 2],
    ['tag', 3],
    ['data', 4]
  ])('rejects a changed %s', (_name, part) => {
    expect(() => decryptCredential(flip(encryptCredential('secret'), part))).toThrow()
  })

  it.each(['enc:v1:', 'enc:v1:YQ==', 'enc:v1:YWFhYWFhYWFhYWFh:YQ==:YQ=='])(
    'rejects the malformed value %s',
    (value) => expect(() => decryptCredential(value)).toThrow()
  )

  it('rejects another key', () => {
    const stored = encryptCredential('secret')
    vi.stubEnv('INTEGRATION_ENCRYPTION_KEY', 'key-two')
    expect(() => decryptCredential(stored)).toThrow()
  })

  it('uses the internal token without an own key', () => {
    vi.stubEnv('INTEGRATION_ENCRYPTION_KEY', '')
    const stored = encryptCredential('secret')
    expect(decryptCredential(stored)).toBe('secret')
    vi.stubEnv('INTERNAL_API_TOKEN', 'changed')
    expect(() => decryptCredential(stored)).toThrow()
  })

  it('stores as before and warns without any key', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stored = encryptCredential('secret')
    vi.stubEnv('INTEGRATION_ENCRYPTION_KEY', '')
    vi.stubEnv('INTERNAL_API_TOKEN', '')
    expect(encryptCredential('secret')).toBe('secret')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(decryptCredential('legacy')).toBe('legacy')
    expect(() => decryptCredential(stored)).toThrow()
  })
})
