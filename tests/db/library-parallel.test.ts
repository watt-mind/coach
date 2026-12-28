import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  createError,
  defineEventHandler,
  getQuery,
  getRouterParam,
  readBody,
  type H3Event
} from 'h3'
import { prisma } from '../../server/utils/db'
import { lockUser } from '../../server/utils/user-lock'

vi.mock('#auth', () => ({ getServerSession: async () => ({ user: { id: 'library-parallel' } }) }))
vi.stubGlobal('defineEventHandler', defineEventHandler)
vi.stubGlobal('getRouterParam', getRouterParam)
vi.stubGlobal('getQuery', getQuery)
vi.stubGlobal('readBody', readBody)
vi.stubGlobal('createError', createError)

const moveFolder = (await import('../../server/api/library/workout-folders/[id].patch')).default
const userId = 'library-parallel'
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id: userId, email: 'library-parallel@example.test' } })
})
afterEach(clear)

function request(method: string, body: unknown, id?: string) {
  return {
    method,
    path: '/',
    context: { params: { id } },
    node: { req: { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } }
  } as unknown as H3Event
}

const waitForWriters = (count: number) =>
  vi.waitFor(
    async () => {
      const blocked = await prisma.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
      expect(blocked).toHaveLength(count)
    },
    { timeout: 3000 }
  )

it('orders workout folders using their positions after the previous move', async () => {
  await prisma.workoutTemplateFolder.createMany({
    data: ['Tempo', 'Recovery', 'Hills'].map((id, order) => ({ id, name: id, order, userId }))
  })
  const move = (id: string, beforeId: string) =>
    moveFolder(request('PATCH', { parentId: null, beforeId }, id))
  const moves: unknown[] = []
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    moves.push(move('Hills', 'Tempo'))
    await waitForWriters(1)
    moves.push(move('Tempo', 'Hills'))
    await waitForWriters(2)
  })
  await Promise.all(moves)
  const folders = await prisma.workoutTemplateFolder.findMany({
    where: { userId },
    orderBy: { order: 'asc' }
  })
  expect(folders.map(({ id, order }) => [id, order])).toEqual([
    ['Tempo', 0],
    ['Hills', 1],
    ['Recovery', 2]
  ])
})

it('accepts both requests when two devices favorite the same plan', async () => {
  const favorite = (await import('../../server/api/library/plans/favorite.post')).default
  const { id: planId } = await prisma.trainingPlan.create({ data: { userId, isTemplate: true } })
  const save = () => favorite(request('POST', { planId, isFavorite: true }))
  const saves: unknown[] = []
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE "FavoriteTrainingPlan" IN SHARE MODE`
    saves.push(save(), save())
    await waitForWriters(2)
  })
  expect(await Promise.all(saves)).toEqual([{ success: true }, { success: true }])
  expect(await prisma.favoriteTrainingPlan.count({ where: { userId, planId } })).toBe(1)
})

const deleteTemplate = (await import('../../server/api/library/workouts/[id].delete')).default
const deleteWorkoutFolder = (await import('../../server/api/library/workout-folders/[id].delete'))
  .default
const deletePlanFolder = (await import('../../server/api/library/plan-folders/[id].delete')).default
it.each([
  ['template', deleteTemplate],
  ['workout folder', deleteWorkoutFolder],
  ['plan folder', deletePlanFolder]
] as const)('handles a second deletion of the same %s', async (name, remove) => {
  const data = { id: userId, userId, name }
  if (name === 'template')
    await prisma.workoutTemplate.create({
      data: { id: userId, userId, title: name, type: 'Ride', durationSec: 600 }
    })
  if (name === 'workout folder') await prisma.workoutTemplateFolder.create({ data })
  if (name === 'plan folder') await prisma.trainingPlanFolder.create({ data })
  const drop = () => remove(request('DELETE', {}, userId))
  let pending!: Promise<PromiseSettledResult<unknown>[]>
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    if (name === 'template') await tx.$executeRaw`LOCK TABLE "WorkoutTemplate" IN SHARE MODE`
    if (name === 'workout folder')
      await tx.$executeRaw`LOCK TABLE "WorkoutTemplateFolder" IN SHARE MODE`
    if (name === 'plan folder') await tx.$executeRaw`LOCK TABLE "TrainingPlanFolder" IN SHARE MODE`
    pending = Promise.allSettled([drop(), drop()])
    await waitForWriters(2)
  })
  const responses = await pending
  expect(
    responses.map((r) => (r.status === 'fulfilled' ? 200 : r.reason.statusCode)).sort()
  ).toEqual([200, 404])
})
