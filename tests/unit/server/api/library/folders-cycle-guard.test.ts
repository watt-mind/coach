import { beforeEach, describe, expect, it, vi } from 'vitest'

const { folders, db } = vi.hoisted(() => {
  const folders: any[] = []
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  const model = {
    findFirst: async ({ where }: any) => {
      await tick()
      return folders.find((folder) => folder.id === where.id) ?? null
    },
    findMany: async (args: any) => {
      await tick()
      return folders
        .filter((folder) => !('parentId' in args.where) || folder.parentId === args.where.parentId)
        .map((folder) => ({ ...folder }))
    },
    update: async ({ where, data }: any) => {
      await tick()
      return Object.assign(
        folders.find((folder) => folder.id === where.id)!,
        data
      )
    }
  }
  // A row lock is held until the transaction that took it ends
  let tail = Promise.resolve()
  const db = {
    trainingPlanFolder: model,
    workoutTemplateFolder: model,
    $transaction: async (callback: any) => {
      let release = () => {}
      try {
        return await callback({
          ...db,
          $queryRaw: async () => {
            const previous = tail
            tail = new Promise<void>((resolve) => (release = resolve))
            await previous
          }
        })
      } finally {
        release()
      }
    }
  }
  return { folders, db }
})

vi.mock('../../../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { id: 'user-1' } })
}))
vi.mock('../../../../../server/utils/library-access', () => ({
  getLibraryAccessContext: vi.fn(() => ({ isCoaching: false })),
  getReadableLibraryOwnerIds: vi.fn(() => ['user-1']),
  parseLibraryScope: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (handler: any) => handler)
vi.stubGlobal('getRouterParam', (event: any) => event.id)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (input: any) => Object.assign(new Error(input.message), input))

const routes = {
  plan: () => import('../../../../../server/api/library/plan-folders/[id].patch'),
  workout: () => import('../../../../../server/api/library/workout-folders/[id].patch')
}

describe.each(['plan', 'workout'] as const)('%s folder moves', (kind) => {
  let move: (id: string, parentId: string) => Promise<any>

  beforeEach(async () => {
    const handler = (await routes[kind]()).default as any
    move = (id, parentId) => handler({ id, body: { parentId } })
    folders.splice(
      0,
      folders.length,
      { id: 'a', userId: 'user-1', parentId: null },
      { id: 'b', userId: 'user-1', parentId: null }
    )
  })

  it('commits only one of two opposite moves made at once', async () => {
    const results = await Promise.allSettled([move('a', 'b'), move('b', 'a')])

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(folders.filter((folder) => folder.parentId === null)).toHaveLength(1)
  })

  it('refuses a move into itself or a descendant', async () => {
    await move('b', 'a')

    await expect(move('a', 'a')).rejects.toMatchObject({ statusCode: 400 })
    await expect(move('a', 'b')).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe.each(['plan', 'workout'] as const)('%s folder order', (kind) => {
  it('keeps positions on rename and repairs tied positions on a move', async () => {
    const patch = (await routes[kind]()).default as any
    folders.splice(
      0,
      folders.length,
      ...['Alpha', 'Zulu', 'Last'].map((name, i) => ({
        name,
        id: name,
        parentId: null,
        userId: 'user-1',
        order: i === 1 ? 0 : i
      }))
    )
    const spy = vi.spyOn(db.workoutTemplateFolder, 'update')
    await patch({ id: 'Last', body: { name: 'End' } })
    expect(spy).toHaveBeenCalledTimes(1)
    await patch({ id: 'Zulu', body: { parentId: null, beforeId: 'Alpha' } })
    expect(folders.map((f) => f.order)).toEqual([1, 0, 2])
    expect(spy).toHaveBeenCalledTimes(2)
    spy.mockRestore()
  })
  it('moves a child before a root folder', async () => {
    const patch = (await routes[kind]()).default as any
    folders.splice(
      0,
      folders.length,
      { id: 'a', name: 'A', order: 0, parentId: null, userId: 'user-1' },
      { id: 'b', name: 'B', order: 0, parentId: 'a', userId: 'user-1' }
    )
    await patch({ id: 'b', body: { parentId: null, beforeId: 'a' } })
    expect(folders.map((f) => [f.parentId, f.order])).toEqual([
      [null, 1],
      [null, 0]
    ])
  })

  it('moves a folder up among its siblings and keeps it there', async () => {
    const patch = (await routes[kind]()).default as any
    folders.splice(
      0,
      folders.length,
      ...['Alpha', 'Zulu'].map((name, order) => ({
        name,
        id: name,
        parentId: null,
        userId: 'user-1',
        order
      }))
    )
    await patch({ id: 'Zulu', body: { parentId: null, beforeId: 'Alpha' } })
    expect(folders.map((f) => f.order)).toEqual([1, 0])
  })
})
