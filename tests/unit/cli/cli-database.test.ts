import { afterEach, expect, it, vi } from 'vitest'
import { openCliDatabase } from '../../../cli/database'
import pbCheck from '../../../cli/debug/pb-check'

const db = vi.hoisted(() => ({
  pool: vi.fn(),
  end: vi.fn(),
  disconnect: vi.fn(),
  detect: vi.fn(),
  candidates: vi.fn(() => []),
  streams: vi.fn(async () => ({ time: [0, 1] }))
}))
vi.mock('pg', () => ({
  default: {
    Pool: class {
      constructor(config: unknown) {
        db.pool(config)
      }
      end = db.end
    }
  }
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn() }))
vi.mock('@prisma/client', () => ({
  PrismaClient: class {
    workout = { findUnique: async () => ({ id: 'w', date: new Date() }) }
    $disconnect = db.disconnect
  }
}))
vi.mock('../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { detectPBs: db.detect, collectCandidates: db.candidates }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findByWorkoutId: db.streams }
}))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it('rejects a missing production URL even with a default database', () => {
  vi.stubEnv('DATABASE_URL', 'default')
  vi.stubEnv('DATABASE_URL_PROD', undefined)
  expect(() => openCliDatabase(true)).toThrow('DATABASE_URL_PROD')
  expect(db.pool).not.toHaveBeenCalled()
})

it('pins the selected client and releases its pool even on disconnect failure', async () => {
  vi.stubEnv('DATABASE_URL_PROD', 'selected')
  const previous = globalThis.prismaGlobalV2
  const { prisma, close } = openCliDatabase(true)
  expect(db.pool).toHaveBeenCalledWith({ connectionString: 'selected' })
  expect(globalThis.prismaGlobalV2).toBe(prisma)
  db.disconnect.mockRejectedValueOnce(new Error('disconnect'))
  await expect(close()).rejects.toThrow('disconnect')
  expect(globalThis.prismaGlobalV2).toBe(previous)
  expect(db.end).toHaveBeenCalledOnce()
})

it('only calls the mutating PB service with --apply', async () => {
  vi.stubEnv('DATABASE_URL', 'default')
  await pbCheck.parseAsync(['w'], { from: 'user' })
  expect(db.candidates).toHaveBeenCalledOnce()
  expect(db.detect).not.toHaveBeenCalled()
  await pbCheck.parseAsync(['w', '--apply'], { from: 'user' })
  expect(db.detect).toHaveBeenCalledOnce()
})
