import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_STRENGTH_SETS,
  normalizeStrengthExerciseLibraryItem,
  normalizeStrengthSetRows
} from '../../../../server/utils/strength-exercise-library'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'item-1')

const { create, update } = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }))

vi.mock('../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    strengthExerciseLibraryItem: {
      create,
      update,
      findFirst: vi.fn(async () => ({ id: 'item-1', userId: 'user-1', title: 'Squat' }))
    }
  }
}))

const post = (await import('../../../../server/api/library/strength-exercises/index.post'))
  .default as any
const patch = (await import('../../../../server/api/library/strength-exercises/[id].patch'))
  .default as any

const tooMany = [
  ['sets', { sets: MAX_STRENGTH_SETS + 1 }],
  ['setRows', { setRows: Array.from({ length: MAX_STRENGTH_SETS + 1 }, () => ({})) }]
] as const

describe('strength exercise set limits', () => {
  beforeEach(() => vi.clearAllMocks())

  describe.each([
    ['POST', post],
    ['PATCH', patch]
  ])('%s', (_method, handler) => {
    it.each(tooMany)('rejects too many %s', async (_field, body) => {
      await expect(handler({ body: { title: 'Squat', ...body } })).rejects.toMatchObject({
        statusCode: 400
      })
      expect(create).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
    })
  })

  it('accepts the limit', () => {
    const item = normalizeStrengthExerciseLibraryItem({ title: 'Squat', sets: MAX_STRENGTH_SETS })

    expect(item.setRows).toHaveLength(MAX_STRENGTH_SETS)
    expect(item.sets).toBe(MAX_STRENGTH_SETS)
  })

  it('never builds more rows than the limit', () => {
    expect(normalizeStrengthSetRows(undefined, 100_000)).toHaveLength(MAX_STRENGTH_SETS)
    expect(normalizeStrengthSetRows(Array.from({ length: 500 }, () => ({})))).toHaveLength(
      MAX_STRENGTH_SETS
    )
  })
})
