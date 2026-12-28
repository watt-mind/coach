import fs, { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import data from '../../../cli/users/data'
import { prisma as sharedPrisma } from '../../../server/utils/db'

const { sections } = vi.hoisted(() => ({ sections: vi.fn() }))

vi.mock('@prisma/client', async (original) => ({
  ...(await original<object>()),
  PrismaClient: class {
    options: any
    constructor(options: any) {
      this.options = options
    }
    user = { findFirst: async () => ({ id: 'u', email: 'a@example.invalid' }) }
    workout = { count: async () => 1 }
    plannedWorkout = this.workout
    wellness = this.workout
    chatParticipant = this.workout
    $disconnect = async () => {}
  }
}))
vi.mock('pg', () => {
  class Pool {
    options: any
    constructor(options: any) {
      this.options = options
    }
    end = async () => {}
  }
  return { default: { Pool } }
})
vi.mock('@prisma/adapter-pg', () => ({
  PrismaPg: class {
    url: string
    constructor(pool: any) {
      this.url = pool.options.connectionString
    }
  }
}))
vi.mock('../../../server/utils/data-management/collector', () => ({
  UserUniverseCollector: class {
    exportSections = sections
  }
}))
vi.mock('../../../server/utils/data-management/importer', () => ({ UserUniverseImporter: vi.fn() }))
vi.mock('../../../cli/users/data-transfer', async () => ({
  default: new (await import('commander')).Command('transfer')
}))

let folder: string
const run = (file: string) =>
  data.parseAsync(['export', 'u', '--prod', '--output', path.join(folder, file)], { from: 'user' })

beforeEach(async () => {
  folder = await mkdtemp(path.join(process.cwd(), '.export-test-'))
  vi.stubEnv('DATABASE_URL_PROD', 'postgresql://prod.invalid/db')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await rm(folder, { recursive: true, force: true })
})

it('reads recordings from the chosen database and writes a complete file', async () => {
  let url = ''
  sections.mockReturnValue([
    {
      key: 'activities',
      collect: async () => {
        url = (sharedPrisma as any).options.adapter.url
        return { fitFiles: [{ fileData: new Uint8Array([1, 2]) }] }
      }
    }
  ])

  await run('out.json.gz')

  expect(url).toBe('postgresql://prod.invalid/db')
  const text = gunzipSync(await readFile(path.join(folder, 'out.json.gz'))).toString()
  expect(JSON.parse(text)).toEqual({
    activities: { fitFiles: [{ fileData: { type: 'Buffer', data: [1, 2] } }] }
  })
  expect(await readdir(folder)).toEqual(['out.json.gz'])
})

it('leaves no file behind when reading fails', async () => {
  sections.mockReturnValue([
    { key: 'metadata', collect: async () => ({}) },
    { key: 'profile', collect: () => Promise.reject(new Error('database gone')) }
  ])
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as any)

  await run('out.json')

  expect(exit).toHaveBeenCalledWith(1)
  expect(await readdir(folder)).toEqual([])
})

it('keeps two exports to the same file apart until each is complete', async () => {
  let started = 0
  let release = () => {}
  const bothStarted = new Promise<void>((resolve) => (release = resolve))
  sections.mockImplementation(() => {
    const name = `export-${++started}`
    if (started === 2) release()
    return [
      { key: 'metadata', collect: async () => ({ name, text: 'x'.repeat(100_000) }) },
      { key: 'profile', collect: () => bothStarted.then(() => ({ name })) }
    ]
  })
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as any)

  await Promise.all([run('out.json'), run('out.json')])

  expect(exit).not.toHaveBeenCalled()
  const saved = JSON.parse(await readFile(path.join(folder, 'out.json'), 'utf-8'))
  expect(saved.profile.name).toBe(saved.metadata.name)
  expect(await readdir(folder)).toEqual(['out.json'])
})

it.each(['ERR_STRING_TOO_LONG', 'ERR_FS_FILE_TOO_LARGE'])(
  'says that an export is too large to import (%s)',
  async (code) => {
    vi.spyOn(process, 'exit').mockImplementation((() => {}) as any)
    vi.stubEnv('DATABASE_URL', 'postgresql://local.invalid/db')
    vi.spyOn(fs, 'readFile').mockRejectedValue(
      Object.assign(new Error('Cannot create a string longer than 0x1fffffe8 characters'), { code })
    )

    await data.parseAsync(['import', 'big.json'], { from: 'user' })

    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('Import failed'),
      expect.stringMatching(/too large.*about 511 MB.*users data transfer/s)
    )
  }
)
