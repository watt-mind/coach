import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const Storage = vi.fn()
vi.mock('@google-cloud/storage', () => ({ Storage }))

const load = async (keyJson: string) => {
  vi.stubEnv('GCS_KEY_JSON', keyJson)
  vi.stubEnv('NODE_ENV', 'development')
  vi.resetModules()
  await import('../../../../server/utils/storage')
  return Storage.mock.calls.at(-1)![0]
}

describe('GCS_KEY_JSON handling', () => {
  const warn = vi.spyOn(console, 'warn')
  const error = vi.spyOn(console, 'error')

  beforeEach(() => {
    warn.mockReset().mockImplementation(() => {})
    error.mockReset().mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('treats an unparseable key as unset and warns in one line', async () => {
    const options = await load('{')

    expect(options.credentials).toBeUndefined()
    expect(options.keyFilename).toBe('gcs-key.json')
    expect(error).not.toHaveBeenCalled()
    expect(warn.mock.calls).toEqual([[expect.stringContaining('GCS_KEY_JSON is not valid JSON')]])
  })

  it('passes a valid key to the client', async () => {
    const options = await load('{"client_email":"a@example.com"}')

    expect(options.credentials).toEqual({ client_email: 'a@example.com' })
    expect(options.keyFilename).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })
})
