import { beforeEach, describe, expect, it, vi } from 'vitest'

import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'

type Row = Record<string, any>

const db = vi.hoisted(() => {
  const state = { relationships: [] as Row[], requests: [] as Row[], codeUpdates: [] as Row[] }
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([key, value]) => row[key] === value)
  const client: Row = {
    $queryRaw: async () => [],
    coachingRelationship: {
      findUnique: async ({ where }: Row) =>
        state.relationships.find((row) => matches(row, where.coachId_athleteId)) ?? null,
      findFirst: async ({ where }: Row) =>
        state.relationships.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where }: Row) => state.relationships.filter((row) => matches(row, where)),
      update: async ({ where, data }: Row) =>
        Object.assign(
          state.relationships.find((row) => matches(row, where))!,
          data
        ),
      upsert: async ({ where, update }: Row) =>
        Object.assign(
          state.relationships.find((row) => matches(row, where.coachId_athleteId))!,
          update
        )
    },
    coachingRequest: {
      findFirst: async ({ where }: Row) => state.requests.find((row) => matches(row, where)),
      updateMany: async ({ where, data }: Row) => {
        const rows = state.requests.filter((row) => matches(row, where))
        rows.forEach((row) => Object.assign(row, data))
        return { count: rows.length }
      }
    },
    coachingInvite: {
      updateMany: async (args: Row) => {
        state.codeUpdates.push(args)
        return { count: 0 }
      }
    }
  }
  client.$transaction = async (callback: any) => callback(client)
  return { state, client }
})

vi.mock('../../../../../server/utils/db', () => ({ prisma: db.client }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async (event: any) => event.user)
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('coachingRepository', coachingRepository)

const api = '../../../../../server/api/coaching'
const { requireAuth } = await import('../../../../../server/utils/auth-guard')
const { default: patchCoach } = await import(`${api}/coaches/[id]/status.patch`)
const { default: patchAthlete } = await import(`${api}/athletes/[id]/status.patch`)

const asAthlete = (status: string, user = 'athlete', id = 'coach') =>
  patchCoach({ user: { id: user }, params: { id }, body: { status }, context: {} })
const asCoach = (status: string, user = 'coach', id = 'athlete') =>
  patchAthlete({ user: { id: user }, params: { id }, body: { status }, context: {} })
const hasAccess = () => coachingRepository.checkRelationship('coach', 'athlete')

describe('suspending a coaching relationship (CW-105)', () => {
  beforeEach(() => {
    vi.mocked(requireAuth).mockClear()
    db.state.relationships = [
      {
        id: 'rel-1',
        coachId: 'coach',
        athleteId: 'athlete',
        status: 'ACTIVE',
        permissions: { notes: true },
        createdAt: new Date('2026-01-01T00:00:00Z')
      }
    ]
    db.state.requests = []
    db.state.codeUpdates = []
  })

  it.each([
    ['athlete', asAthlete, asCoach],
    ['coach', asCoach, asAthlete]
  ])('lets the %s suspend, and only them reactivate', async (party, own, other) => {
    await expect(own('SUSPENDED')).resolves.toEqual({ status: 'SUSPENDED' })
    expect(requireAuth).toHaveBeenCalledWith(expect.anything(), ['coaching:write'])
    expect(await hasAccess()).toBe(false)
    expect(await coachingRepository.getCoachesForAthlete('athlete')).toEqual([])
    expect(db.state.relationships[0]!.permissions).toEqual({ notes: true, suspendedBy: [party] })

    await expect(other('ACTIVE')).rejects.toMatchObject({ statusCode: 403 })
    expect(await hasAccess()).toBe(false)

    await expect(own('ACTIVE')).resolves.toEqual({ status: 'ACTIVE' })
    expect(await hasAccess()).toBe(true)
    expect(db.state.relationships[0]!.permissions).toMatchObject({ notes: true })
  })

  it('stays suspended until both parties have taken their suspension back', async () => {
    await asCoach('SUSPENDED')
    await asAthlete('SUSPENDED')

    await expect(asCoach('ACTIVE')).resolves.toEqual({ status: 'SUSPENDED' })
    expect(await hasAccess()).toBe(false)
    await expect(asCoach('ACTIVE')).rejects.toMatchObject({ statusCode: 403 })

    await expect(asAthlete('ACTIVE')).resolves.toEqual({ status: 'ACTIVE' })
    expect(await hasAccess()).toBe(true)
  })

  it('returns 404 for a relationship of other users', async () => {
    await expect(asAthlete('SUSPENDED', 'stranger')).rejects.toMatchObject({ statusCode: 404 })
    await expect(asCoach('SUSPENDED', 'stranger')).rejects.toMatchObject({ statusCode: 404 })
    expect(await hasAccess()).toBe(true)
  })

  it('rejects other statuses', async () => {
    await expect(asAthlete('REMOVED')).rejects.toMatchObject({ statusCode: 400 })
  })

  it('cancels an open request when the athlete suspends, but honours a new one', async () => {
    const request = { id: 'old', coachId: 'coach', athleteId: 'athlete', status: 'PENDING' }
    db.state.requests = [request]
    await asAthlete('SUSPENDED')

    await expect(coachingRepository.approveCoachingRequest('coach', 'old')).rejects.toThrow()
    expect(await hasAccess()).toBe(false)

    db.state.requests.push({ ...request, id: 'new', status: 'PENDING' })
    await coachingRepository.approveCoachingRequest('coach', 'new')
    expect(await hasAccess()).toBe(true)

    // The earlier suspension no longer counts.
    await asCoach('SUSPENDED')
    await expect(asCoach('ACTIVE')).resolves.toEqual({ status: 'ACTIVE' })
  })
})
