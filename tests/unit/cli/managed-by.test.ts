import { expect, it, vi } from 'vitest'
import command from '../../../cli/backfill/managed-by'
const { findMany, updateMany } = vi.hoisted(() => ({
  findMany: vi.fn(async (_args: any) => [{ id: 'candidate' }]),
  updateMany: vi.fn(async (_args: any) => ({ count: 0 }))
}))
vi.mock('@prisma/client', () => ({
  PrismaClient: class {
    plannedWorkout = { findMany, updateMany }
    $disconnect = vi.fn()
  }
}))
it('protects athlete ownership at selection and again when applying every heuristic', async () => {
  await command.parseAsync([], { from: 'user' })
  for (const query of [findMany, updateMany]) {
    expect(query).toHaveBeenCalledTimes(3)
    for (const [args] of query.mock.calls) expect(args.where.managedBy.notIn).toContain('USER')
  }
})
