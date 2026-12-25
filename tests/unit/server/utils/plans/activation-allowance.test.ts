import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getBlockAllowance,
  takeActivationUnit
} from '../../../../../server/utils/plans/activation-allowance'

const { usage, prisma } = vi.hoisted(() => {
  const usage: any[] = []
  let lastTransaction: Promise<unknown> = Promise.resolve()
  const prisma: any = {
    trainingBlock: {
      findMany: async () => [
        { id: 'block-1', weeks: [] },
        { id: 'block-2', weeks: [] }
      ]
    },
    weeklyTrainingPlan: { findFirst: async () => null },
    llmUsage: {
      findFirst: async ({ where }: any) =>
        usage.find(
          (row) =>
            row.success &&
            row.createdAt >= (where.createdAt?.gte ?? 0) &&
            (where.counted === undefined || row.counted === where.counted)
        ) ?? null,
      count: async ({ where }: any) =>
        usage.filter((row) => row.entityId === where.entityId && !row.counted).length,
      update: async ({ where, data }: any) =>
        Object.assign(
          usage.find((row) => row.id === where.id),
          data
        )
    },
    $executeRaw: vi.fn(),
    // One after the other, as the lock makes them
    $transaction: (run: any) => (lastTransaction = lastTransaction.then(() => run(prisma)))
  }
  return { usage, prisma }
})
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ listActiveTaskRuns: vi.fn() }))

const created = new Date('2026-06-01T10:00:00Z')
const log = (entityId: string, minute: number, success = true) => {
  const id = `usage-${usage.length + 1}`
  const createdAt = new Date(created.getTime() + minute * 60_000)
  usage.push({ id, entityId, createdAt, success, counted: false })
  return id
}
const take = (usageId: string) =>
  takeActivationUnit({ userId: 'user-1', trainingPlanId: 'plan-1', usageId, since: created })

describe('the allowance of an activation', () => {
  beforeEach(() => {
    usage.length = 0
  })

  it('is taken once, however many blocks are generated and in whatever order they finish', async () => {
    const [first, second, retry] = [log('block-2', 1), log('block-1', 2), log('block-1', 3)]
    await Promise.all([take(retry), take(second), take(first)])
    expect(usage.filter((row) => row.counted).map((row) => row.id)).toEqual([retry])
  })

  it('covers a failing block only so many times', async () => {
    const block = {
      id: 'block-1',
      trainingPlanId: 'plan-1',
      createdAt: created,
      weeks: [{ explanation: null }],
      plan: { status: 'ACTIVE' }
    }
    expect(await getBlockAllowance(block, 'user-1')).toBe('shared')
    log('block-2', 1)
    expect(await getBlockAllowance(block, 'user-1')).toBe('covered')
    for (let minute = 2; minute < 12; minute++) log('block-1', minute, minute % 2 === 0)
    expect(await getBlockAllowance(block, 'user-1')).toBe('own')
  })
})
