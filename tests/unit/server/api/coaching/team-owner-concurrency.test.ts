import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => {
  const state = {
    members: new Map<string, { teamId: string; userId: string; role: string; status: string }>(),
    lock: Promise.resolve()
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 2))

  const teamMember = {
    findUnique: async ({ where }: any) => {
      await tick()
      return state.members.get(where.teamId_userId.userId) ?? null
    },
    count: async ({ where }: any) => {
      await tick()
      return [...state.members.values()].filter(
        (m) => m.teamId === where.teamId && m.role === where.role && m.status === where.status
      ).length
    },
    update: async ({ where, data }: any) => {
      await tick()
      const member = state.members.get(where.teamId_userId.userId)
      if (!member) throw new Error('Not found')
      Object.assign(member, data)
      return { ...member }
    },
    delete: async ({ where }: any) => {
      await tick()
      const member = state.members.get(where.teamId_userId.userId)
      state.members.delete(where.teamId_userId.userId)
      return member
    }
  }

  const athleteGroupMember = {
    deleteMany: async () => ({ count: 0 })
  }

  const user = { findUnique: async () => null }
  const teamInvite = { updateMany: async () => ({ count: 0 }) }

  const prisma = {
    teamMember,
    athleteGroupMember,
    teamInvite,
    user,
    $transaction: async (callbackOrArray: any) => {
      if (Array.isArray(callbackOrArray)) {
        return Promise.all(callbackOrArray)
      }
      let release = () => {}
      const $queryRaw = async (sql: TemplateStringsArray) => {
        if (!/FROM "Team".*FOR (NO KEY )?UPDATE/.test(sql.join('?'))) return []
        const previous = state.lock
        state.lock = new Promise((resolve) => (release = resolve))
        await previous
        return []
      }
      try {
        return await callbackOrArray({
          teamMember,
          athleteGroupMember,
          teamInvite,
          user,
          $queryRaw
        })
      } finally {
        release()
      }
    }
  }

  return { state, prisma }
})

vi.mock('../../../../../server/utils/db', () => ({ prisma: db.prisma }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async (event: any) => ({ id: event.actorId }))
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.params?.[key])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

describe('concurrent last-owner protection for teams', () => {
  beforeEach(() => {
    db.state.members.clear()
    db.state.members.set('owner-1', {
      teamId: 'team-1',
      userId: 'owner-1',
      role: 'OWNER',
      status: 'ACTIVE'
    })
    db.state.members.set('owner-2', {
      teamId: 'team-1',
      userId: 'owner-2',
      role: 'OWNER',
      status: 'ACTIVE'
    })
    db.state.lock = Promise.resolve()
  })

  it('keeps at least one owner when two owners leave at the same time', async () => {
    const { default: removeHandler } =
      await import('../../../../../server/api/coaching/teams/[id]/members/[userId].delete')

    const results = await Promise.allSettled([
      removeHandler({
        actorId: 'owner-1',
        params: { id: 'team-1', userId: 'owner-1' },
        context: {}
      } as any),
      removeHandler({
        actorId: 'owner-2',
        params: { id: 'team-1', userId: 'owner-2' },
        context: {}
      } as any)
    ])

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
    const remainingOwners = [...db.state.members.values()].filter(
      (m) => m.role === 'OWNER' && m.status === 'ACTIVE'
    )
    expect(remainingOwners).toHaveLength(1)
  })

  it('keeps at least one owner when two owners are demoted at the same time', async () => {
    const { default: patchHandler } =
      await import('../../../../../server/api/coaching/teams/[id]/members/[userId].patch')

    const results = await Promise.allSettled([
      patchHandler({
        actorId: 'owner-1',
        params: { id: 'team-1', userId: 'owner-2' },
        body: { role: 'COACH' },
        context: {}
      } as any),
      patchHandler({
        actorId: 'owner-2',
        params: { id: 'team-1', userId: 'owner-1' },
        body: { role: 'COACH' },
        context: {}
      } as any)
    ])

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
    const remainingOwners = [...db.state.members.values()].filter(
      (m) => m.role === 'OWNER' && m.status === 'ACTIVE'
    )
    expect(remainingOwners).toHaveLength(1)
  })
})
