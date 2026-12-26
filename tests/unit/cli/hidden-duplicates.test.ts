import { expect, it, vi } from 'vitest'
import command from '../../../cli/backfill/hidden-duplicates'

const db = vi.hoisted(() => ({ users: vi.fn(), plan: vi.fn() }))
vi.mock('@prisma/client', async (original) => ({
  ...(await original<typeof import('@prisma/client')>()),
  PrismaClient: class {
    user = { findMany: db.users }
    workout = {
      findMany: async () => [{ id: 'w', date: new Date(), isDuplicate: true, duplicateOf: null }]
    }
    $disconnect = vi.fn()
  }
}))
vi.mock('pg', () => ({
  default: {
    Pool: class {
      end = vi.fn()
    }
  }
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn() }))
vi.mock('../../../server/utils/services/deduplicationService', () => ({
  deduplicationService: { planDuplicateRepair: db.plan }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: async (rows: unknown[]) => rows
}))
vi.mock('../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../cli/backfill/hidden-duplicates-undo', () => ({
  UndoFile: class {
    record = async () => true
  }
}))

it('prints a personal best command that actually saves records after showing a workout', async () => {
  const previous = globalThis.prismaGlobalV2
  vi.stubEnv('DATABASE_URL', 'mock')
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const plan = { issues: [{ issue: 'missing' }], merges: [], toShow: ['w'], held: [] }
  db.plan.mockReturnValueOnce(plan).mockReturnValueOnce(plan).mockReturnValue({ issues: [] })
  db.users.mockResolvedValueOnce([{ id: 'u' }]).mockResolvedValue([])
  try {
    await command.parseAsync(['--apply'], { from: 'user' })
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/backfill personal-bests --user-id <account id> --apply/)
    )
  } finally {
    globalThis.prismaGlobalV2 = previous
    log.mockRestore()
    vi.unstubAllEnvs()
  }
})
