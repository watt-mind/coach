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
const movePlanFolder = (await import('../../server/api/library/plan-folders/[id].patch')).default

it.each(['plan', 'workout'])(
  'handles deletion of the destination during a %s folder move',
  async (kind) => {
    const model = kind === 'plan' ? prisma.trainingPlanFolder : prisma.workoutTemplateFolder
    const move = kind === 'plan' ? movePlanFolder : moveFolder
    const data = ['parent', 'child'].map((id) => ({ id, userId, name: id }))
    await model.createMany({ data })
    let pending!: Promise<unknown>
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      pending = Promise.resolve(move(request('PATCH', { parentId: 'parent' }, 'child')))
      await waitForWriters(1)
      if (kind === 'plan') await tx.trainingPlanFolder.delete({ where: { id: 'parent' } })
      else await tx.workoutTemplateFolder.delete({ where: { id: 'parent' } })
    })
    await expect(pending).rejects.toMatchObject({ statusCode: 404 })
  }
)
it.each(['plan', 'workout'])(
  'handles deletion of a %s folder while a rename waits',
  async (kind) => {
    const rename = kind === 'plan' ? movePlanFolder : moveFolder
    const data = { id: userId, userId, name: 'Before' }
    if (kind === 'plan') await prisma.trainingPlanFolder.create({ data })
    else await prisma.workoutTemplateFolder.create({ data })
    let pending!: Promise<unknown>
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      if (kind === 'plan') await tx.trainingPlanFolder.delete({ where: { id: userId } })
      else await tx.workoutTemplateFolder.delete({ where: { id: userId } })
      pending = Promise.resolve(rename(request('PATCH', { name: 'After' }, userId)))
      await waitForWriters(1)
    })
    await expect(pending).rejects.toMatchObject({ statusCode: 404 })
  }
)

const createWorkout = (await import('../../server/api/library/workouts/index.post')).default
const createPlan = (await import('../../server/api/library/plans/index.post')).default
const moveWorkouts = (await import('../../server/api/library/workouts/bulk-move.post')).default
const movePlans = (await import('../../server/api/library/plans/bulk-move.post')).default

it.each([
  ['create workout', createWorkout],
  ['create plan', createPlan],
  ['move workouts', moveWorkouts],
  ['move plans', movePlans]
] as const)('handles removal of a folder while saving items into it (%s)', async (action, save) => {
  const isPlan = action.includes('plan')
  const data = { id: userId, userId, name: 'Folder' }
  if (isPlan) await prisma.trainingPlanFolder.create({ data })
  else await prisma.workoutTemplateFolder.create({ data })
  if (action === 'move plans')
    await prisma.trainingPlan.create({ data: { id: userId, userId, isTemplate: true } })
  if (action === 'move workouts')
    await prisma.workoutTemplate.create({
      data: { id: userId, userId, title: 'Ride', type: 'Ride', durationSec: 600 }
    })
  const body = {
    name: 'Base',
    title: 'Ride',
    type: 'Ride',
    durationSec: 600,
    folderId: userId,
    templateIds: [userId],
    planIds: [userId]
  }
  let pending!: Promise<unknown>
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    if (isPlan) await tx.trainingPlanFolder.delete({ where: { id: userId } })
    else await tx.workoutTemplateFolder.delete({ where: { id: userId } })
    pending = Promise.resolve(save(request('POST', body)))
    await waitForWriters(1)
  })
  await expect(pending).rejects.toMatchObject({ statusCode: 404 })
  const items = isPlan
    ? await prisma.trainingPlan.findMany({ where: { userId } })
    : await prisma.workoutTemplate.findMany({ where: { userId } })
  expect(items.map((i) => i.folderId)).toEqual(action.startsWith('move') ? [null] : [])
})

const addWorkoutFolder = (await import('../../server/api/library/workout-folders/index.post'))
  .default
const addPlanFolder = (await import('../../server/api/library/plan-folders/index.post')).default

it.each([
  ['plan', addPlanFolder],
  ['workout', addWorkoutFolder]
] as const)('reports a removed parent when creating a %s folder', async (kind, add) => {
  const folder = { id: userId, userId, name: 'Destination' }
  if (kind === 'plan') await prisma.trainingPlanFolder.create({ data: folder })
  else await prisma.workoutTemplateFolder.create({ data: folder })
  let pending!: Promise<unknown>
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    if (kind === 'plan') await tx.trainingPlanFolder.delete({ where: { id: userId } })
    else await tx.workoutTemplateFolder.delete({ where: { id: userId } })
    pending = Promise.resolve(add(request('POST', { name: 'Base', parentId: userId })))
    await waitForWriters(1)
  })
  await expect(pending).rejects.toMatchObject({
    statusCode: 404,
    message: 'Parent folder not found'
  })
})

it.each([
  ['plan', addPlanFolder],
  ['workout', addWorkoutFolder]
] as const)('appends simultaneous root %s folders at distinct positions', async (kind, add) => {
  let pending!: Promise<unknown[]>
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    if (kind === 'plan') await tx.$executeRaw`LOCK TABLE "TrainingPlanFolder" IN SHARE MODE`
    else await tx.$executeRaw`LOCK TABLE "WorkoutTemplateFolder" IN SHARE MODE`
    pending = Promise.all(['Tempo', 'Hills'].map((name) => add(request('POST', { name }))))
    await waitForWriters(2)
  })
  await pending
  const rows =
    kind === 'plan'
      ? await prisma.trainingPlanFolder.findMany({ where: { userId } })
      : await prisma.workoutTemplateFolder.findMany({ where: { userId } })
  expect(rows.map((row) => row.order).sort()).toEqual([0, 1])
})

const editWorkout = (await import('../../server/api/library/workouts/[id].patch')).default
const importPlan = (await import('../../server/api/library/plans/[id]/import.post')).default

it.each([
  ['workout edit', editWorkout],
  ['plan import', importPlan]
] as const)('reports a removed destination during a %s', async (action, save) => {
  const isPlan = action.startsWith('plan')
  const folder = { id: userId, userId, name: 'Destination' }
  if (isPlan) await prisma.trainingPlanFolder.create({ data: folder })
  else await prisma.workoutTemplateFolder.create({ data: folder })
  if (action === 'workout edit') {
    await prisma.workoutTemplate.create({
      data: { id: userId, userId, title: 'Ride', type: 'Ride', durationSec: 600 }
    })
  }
  if (action === 'plan import') {
    await prisma.user.create({
      data: {
        id: 'library-author',
        email: 'library-author@example.test',
        trainingPlans: {
          create: { id: userId, isTemplate: true, visibility: 'PUBLIC', accessState: 'FREE' }
        }
      }
    })
  }

  const body = { folderId: userId }
  let pending!: Promise<unknown>
  try {
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      if (isPlan) await tx.trainingPlanFolder.delete({ where: { id: userId } })
      else await tx.workoutTemplateFolder.delete({ where: { id: userId } })
      pending = Promise.resolve(
        save(request(action === 'workout edit' ? 'PATCH' : 'POST', body, userId))
      )
      await waitForWriters(1)
    })
    await expect(pending).rejects.toMatchObject({ statusCode: 404 })
  } finally {
    if (action === 'plan import') await prisma.user.delete({ where: { id: 'library-author' } })
  }
})
