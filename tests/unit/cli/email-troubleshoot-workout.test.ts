import { afterEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  workout: { findUnique: vi.fn() },
  emailPreference: { findUnique: vi.fn() },
  emailSuppression: { findFirst: vi.fn() },
  emailDelivery: { findMany: vi.fn(), findFirst: vi.fn() },
  $disconnect: vi.fn()
}))
vi.mock('@prisma/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@prisma/client')>()),
  PrismaClient: vi.fn(function () {
    return db
  })
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn() }))
vi.mock('pg', () => ({
  default: {
    Pool: vi.fn(function () {
      return { end: vi.fn() }
    })
  }
}))
vi.mock('../../../server/utils/db', () => ({ prisma: db }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('names the withdrawn AI permission as the reason (CW-1224)', async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://test.invalid/test')
  db.workout.findUnique.mockResolvedValue({
    id: 'w1',
    userId: 'u1',
    date: new Date('2026-01-01T10:00:00Z'),
    durationSec: 3600,
    user: { aiAutoAnalyzeWorkouts: true, aiConsentGranted: false }
  })
  db.emailDelivery.findMany.mockResolvedValue([])
  const lines: string[] = []
  vi.spyOn(console, 'log').mockImplementation((line) => void lines.push(String(line)))
  vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)
  const { default: emailCommand } = await import('../../../cli/email/index')

  await emailCommand.parseAsync(['troubleshoot-workout', 'w1'], { from: 'user' })

  expect(lines.join('\n')).toContain('AI_PERMISSION_WITHDRAWN')
})
