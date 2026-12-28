import { expect, it, vi } from 'vitest'
import fs from 'fs/promises'
import path from 'path'
import data from '../../../cli/users/data'

vi.mock('fs/promises', () => ({
  default: { mkdir: vi.fn(), writeFile: vi.fn(), rename: vi.fn(), rm: vi.fn() }
}))
vi.mock('../../../server/utils/data-management/collector', () => ({
  UserUniverseCollector: vi.fn()
}))
vi.mock('../../../server/utils/data-management/importer', () => ({ UserUniverseImporter: vi.fn() }))
vi.mock('../../../cli/users/data-transfer', async () => ({
  default: new (await import('commander')).Command('transfer')
}))

it('creates only the parent directory and sends the dedicated API key header', async () => {
  const request = vi.fn(async () => ({
    ok: true,
    json: async () => ({ profile: { email: 'test@example.invalid' } })
  }))
  vi.stubGlobal('fetch', request)
  try {
    await data.parseAsync(
      [
        'api-pull',
        '--host',
        'https://example.invalid',
        '--key',
        'fake',
        '--output',
        'exports/profile.json'
      ],
      { from: 'user' }
    )
    expect(request).toHaveBeenCalledWith(
      'https://example.invalid/api/profile/export',
      expect.objectContaining({ headers: { 'X-API-Key': 'fake', Accept: 'application/json' } })
    )
    expect(fs.mkdir).toHaveBeenCalledWith(path.resolve('exports'), { recursive: true })
    const [partPath, content, options] = vi.mocked(fs.writeFile).mock.calls[0]!
    expect(partPath).not.toBe(path.resolve('exports/profile.json'))
    expect(content).toEqual(expect.any(String))
    expect(options).toEqual({ flag: 'wx' })
    expect(fs.rename).toHaveBeenCalledWith(partPath, path.resolve('exports/profile.json'))
  } finally {
    vi.unstubAllGlobals()
  }
})
