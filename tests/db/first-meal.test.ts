import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createError, defineEventHandler, getRouterParam, readBody, type H3Event } from 'h3'
import { prisma } from '../../server/utils/db'
import { nutritionRepository } from '../../server/utils/repositories/nutritionRepository'

vi.mock('#auth', () => ({ getServerSession: async () => ({ user: { id: 'first-meal' } }) }))
vi.stubGlobal('defineEventHandler', defineEventHandler)
vi.stubGlobal('getRouterParam', getRouterParam)
vi.stubGlobal('readBody', readBody)
vi.stubGlobal('createError', createError)

const patchItems = (await import('../../server/api/nutrition/[id]/items.patch')).default
const userId = 'first-meal'
const date = new Date('2026-03-10')
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
afterEach(clear)

beforeEach(async () => {
  await clear()
  await prisma.user.create({
    data: { id: userId, email: 'first-meal@example.test', timezone: 'UTC' }
  })
})

function add(mealType: string, item: object) {
  const body = JSON.stringify({ action: 'add', mealType, item })
  return patchItems({
    method: 'PATCH',
    context: { params: { id: '2026-03-10' } },
    node: { req: { headers: { 'content-type': 'application/json' }, body } }
  } as unknown as H3Event)
}

const waitForWriters = (count: number) =>
  vi.waitFor(
    async () => {
      const waiting = await prisma.$queryRaw<unknown[]>`
    SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'`
      expect(waiting).toHaveLength(count)
    },
    { timeout: 3000 }
  )

const item = { id: 'rice', name: 'Rice', calories: 200, logged_at: '2026-03-10T12:00:00Z' }

it('saves two first meals from separate devices without an empty day between writes', async () => {
  const saves: unknown[] = []
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE "Nutrition" IN SHARE MODE`
    saves.push(
      add('breakfast', {
        id: 'oats',
        name: 'Oats',
        calories: 300,
        logged_at: '2026-03-10T07:00:00Z'
      }),
      add('lunch', item)
    )
    await waitForWriters(2)
  })
  await Promise.all(saves)
  expect(await nutritionRepository.getByDate(userId, date)).toMatchObject({
    breakfast: [{ id: 'oats' }],
    lunch: [item],
    calories: 500
  })
})

it('adds lunch when another device creates the same day with breakfast', async () => {
  const breakfast = { id: 'oats', name: 'Oats', calories: 300, source: 'manual' }
  let lunch!: ReturnType<typeof patchItems>
  await prisma.$transaction(async (tx) => {
    await nutritionRepository.create({ userId, date, breakfast: [breakfast], calories: 300 }, tx)
    lunch = add('lunch', item)
    await waitForWriters(1)
  })
  await expect(lunch).resolves.toMatchObject({ success: true })
  expect(await nutritionRepository.getByDate(userId, date)).toMatchObject({
    breakfast: [breakfast],
    lunch: [item],
    calories: 500
  })
})
