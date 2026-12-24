import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'
import { createUserNotification } from '../../../../../server/utils/notifications'

type Row = Record<string, any>

const db = vi.hoisted(() => {
  const state = {
    request: {} as Row,
    relationships: [] as Row[],
    /** Runs right before a decline is written, after anything it read. */
    beforeDecline: undefined as undefined | (() => Promise<unknown>)
  }
  const matches = (where: Row) =>
    Object.entries(where).every(([key, value]) => state.request[key] === value)
  const write = async ({ where, data }: Row) => {
    if (data.status === 'DECLINED') await state.beforeDecline?.()
    if (!matches(where)) return []
    Object.assign(state.request, data)
    return [{ ...state.request }]
  }

  const client: Row = {
    coachingRequest: {
      findFirst: async ({ where }: Row) => (matches(where) ? { ...state.request } : null),
      update: async (args: Row) => (await write(args))[0],
      updateMany: async (args: Row) => ({ count: (await write(args)).length }),
      updateManyAndReturn: async (args: Row) => write(args)
    },
    coachingRelationship: {
      upsert: async ({ create }: Row) => {
        state.relationships.push(create)
        return create
      }
    }
  }
  client.$transaction = async (callback: any) => callback(client)
  return { state, client }
})

vi.mock('../../../../../server/utils/db', () => ({ prisma: db.client }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'coach', name: 'Coach' }))
}))
vi.mock('../../../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))

const approve = () => coachingRepository.approveCoachingRequest('coach', 'req')
const decline = () => coachingRepository.declineCoachingRequest('coach', 'req')

describe('coachingRepository.declineCoachingRequest', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.state.request = { id: 'req', coachId: 'coach', athleteId: 'athlete', status: 'PENDING' }
    db.state.relationships = []
    db.state.beforeDecline = undefined
  })
  afterEach(() => vi.unstubAllGlobals())

  it('declines a pending request', async () => {
    await expect(decline()).resolves.toMatchObject({ athleteId: 'athlete', status: 'DECLINED' })
    await expect(approve()).rejects.toThrow('Request not found')
    expect(db.state.relationships).toEqual([])
  })

  it('keeps an approval that lands while the decline is running', async () => {
    db.state.beforeDecline = approve

    await expect(decline()).rejects.toThrow('Request already reviewed')
    expect(db.state.request.status).toBe('APPROVED')
    expect(db.state.relationships).toHaveLength(1)
  })

  it.each([
    ['an already reviewed request with 409', 'req', 409],
    ['an unknown request with 404', 'missing', 404]
  ])('answers %s and notifies nobody', async (_name, requestId, statusCode) => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('getRouterParam', () => requestId)
    vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
    vi.stubGlobal('coachingRepository', coachingRepository)
    db.state.request.status = 'APPROVED'

    const { default: handler } =
      await import('../../../../../server/api/coaching/athletes/requests/[requestId]/decline.post')
    await expect((handler as any)({ context: {} })).rejects.toMatchObject({ statusCode })
    expect(createUserNotification).not.toHaveBeenCalled()
  })
})
