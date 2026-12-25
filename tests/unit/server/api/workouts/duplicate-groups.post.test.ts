import { beforeEach, describe, expect, it, vi } from 'vitest'

import mergeHandler from '../../../../../server/api/workouts/merge.post'
import promoteHandler from '../../../../../server/api/workouts/[id]/promote.post'

const db = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('recalculateStressAfterDate', async () => {})
  return { workouts: [] as any[], records: [] as any[] }
})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { detectPBs: vi.fn(async () => []) }
}))
vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, where: any): boolean =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'OR') return value.some((clause: any) => matches(row, clause))
      if (value?.in) return value.in.includes(row[key])
      return row[key] === value
    })
  const table = (rows: () => any[]) => ({
    findFirst: async ({ where }: any) => rows().find((row) => matches(row, where)) ?? null,
    findMany: async ({ where }: any) =>
      rows()
        .filter((row) => matches(row, where))
        .map((row) => ({ ...row })),
    update: async ({ where, data }: any) => {
      const { separatedFromIds: _, ...rest } = data
      Object.assign(
        rows().find((row) => row.id === where.id),
        rest
      )
    },
    updateMany: async ({ where, data }: any) =>
      rows()
        .filter((row) => matches(row, where))
        .forEach((row) => Object.assign(row, data))
  })
  const client: any = {
    workout: table(() => db.workouts),
    personalBest: table(() => db.records)
  }
  client.$transaction = async (fn: any) => fn(client)
  return { prisma: client }
})

const copy = (id: string, duplicateOf: string | null = null) => ({
  id,
  userId: 'user-1',
  date: new Date('2026-03-28T12:00:00Z'),
  isDuplicate: Boolean(duplicateOf),
  duplicateOf,
  plannedWorkoutId: null,
  autoLinkDisabledAt: null,
  separatedFromIds: []
})
const merge = (primaryWorkoutId: string, secondaryWorkoutId: string) =>
  (mergeHandler as any)({ body: { primaryWorkoutId, secondaryWorkoutId } })
const promote = (id: string) => (promoteHandler as any)({ context: { params: { id } } })
const links = () => Object.fromEntries(db.workouts.map((w) => [w.id, w.duplicateOf]))

describe('manual duplicate groups', () => {
  beforeEach(() => {
    db.workouts = [copy('a'), copy('b'), copy('c')]
    db.records = [{ userId: 'user-1', workoutId: 'b' }]
  })

  it('leaves one visible workout after two merges and a promotion', async () => {
    await merge('b', 'c')
    await merge('a', 'b')
    expect(links()).toEqual({ a: null, b: 'a', c: 'a' })

    await promote('c')

    expect(links()).toEqual({ a: 'c', b: 'c', c: null })
    expect(db.workouts.filter((w) => !w.isDuplicate).map((w) => w.id)).toEqual(['c'])
  })

  it('moves the records to the visible workout', async () => {
    await merge('a', 'b')
    expect(db.records[0].workoutId).toBe('a')

    await promote('b')
    expect(db.records[0].workoutId).toBe('b')
  })

  it('repairs a chain of links on promotion', async () => {
    db.workouts = [copy('a'), copy('b', 'a'), copy('c', 'b')]

    await promote('c')

    expect(links()).toEqual({ a: 'c', b: 'c', c: null })
  })
})
