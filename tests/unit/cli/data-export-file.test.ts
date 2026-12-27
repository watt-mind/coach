import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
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
