import { beforeEach, describe, expect, it, vi } from 'vitest'

import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'

type Row = Record<string, any>

// Stands in for the database, so that several repository calls work on the same rows.
const db = vi.hoisted(() => {
  const state = {
    requests: [] as Row[],
    relationships: [] as Row[],
    codeUpdates: [] as Row[],
    groupMemberDeletes: [] as Row[]
  }
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([key, value]) => row[key] === value)

  const client: Row = {
    coachingRequest: {
      findFirst: async ({ where }: Row) => state.requests.find((row) => matches(row, where)),
      updateMany: async ({ where, data }: Row) => {
        const rows = state.requests.filter((row) => matches(row, where))
        rows.forEach((row) => Object.assign(row, data))
        return { count: rows.length }
      }
    },
    coachingRelationship: {
      findUnique: async ({ where }: Row) =>
        state.relationships.find((row) => matches(row, where.coachId_athleteId)) ?? null,
      upsert: async ({ where, create, update }: Row) => {
        const found = state.relationships.find((row) => matches(row, where.coachId_athleteId))
        if (found) return Object.assign(found, update)
        state.relationships.push({ ...create })
        return create
      },
      deleteMany: async ({ where }: Row) => {
        const kept = state.relationships.filter((row) => !matches(row, where))
        const count = state.relationships.length - kept.length
        state.relationships = kept
        return { count }
      }
    },
    coachingInvite: {
      findUnique: async () => ({
        id: 'code-1',
        athleteId: 'athlete',
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 60_000)
      }),
      updateMany: async (args: Row) => {
        state.codeUpdates.push(args)
        return { count: 1 }
      }
    },
    user: { findUnique: async () => ({ id: 'athlete', email: 'athlete@example.com' }) },
    athleteGroupMember: {
      deleteMany: async (args: Row) => {
        state.groupMemberDeletes.push(args)
        return { count: 1 }
      }
    },
    $queryRaw: async () => [
      {
        id: 'invite-1',
        coachId: 'coach',
        email: null,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 60_000)
      }
    ],
    $executeRaw: async () => 1
  }
  client.$transaction = async (callback: any) => callback(client)
  return { state, client }
})

vi.mock('../../../../../server/utils/db', () => ({ prisma: db.client }))

const request = (id: string, coachId = 'coach', athleteId = 'athlete') => ({
  id,
  coachId,
  athleteId,
  status: 'PENDING'
})
const statusOf = (id: string) => db.state.requests.find((row) => row.id === id)!.status

describe('coaching requests when a pair connects or disconnects', () => {
  beforeEach(() => {
    db.state.requests = [request('old')]
    db.state.relationships = []
    db.state.codeUpdates = []
    db.state.groupMemberDeletes = []
  })

  it.each([
    [
      'a coach invitation',
      () => coachingRepository.acceptAthleteInviteForCoach('athlete', 'INVITE')
    ],
    ['an athlete code', () => coachingRepository.connectAthleteWithCode('coach', 'CODE')]
  ])('closes the open request when %s connects the pair', async (_name, connect) => {
    db.state.requests.push(request('other-coach', 'coach-2'), request('other', 'coach', 'b'))

    await connect()
    expect(statusOf('old')).toBe('APPROVED')

    await coachingRepository.removeRelationship('coach', 'athlete')
    await expect(coachingRepository.approveCoachingRequest('coach', 'old')).rejects.toThrow()
    expect(db.state.relationships).toEqual([])
    expect(statusOf('other-coach')).toBe('PENDING')
    expect(statusOf('other')).toBe('PENDING')
  })

  it('closes a request that is still open when the pair disconnects', async () => {
    db.state.requests.push(request('other-coach', 'coach-2'), request('other', 'coach', 'b'))
    db.state.relationships = [{ coachId: 'coach', athleteId: 'athlete', status: 'ACTIVE' }]

    await expect(coachingRepository.removeRelationship('coach', 'athlete')).resolves.toEqual({
      count: 1
    })

    expect(statusOf('old')).toBe('CANCELLED')
    expect(statusOf('other-coach')).toBe('PENDING')
    expect(statusOf('other')).toBe('PENDING')
    await expect(coachingRepository.approveCoachingRequest('coach', 'old')).rejects.toThrow()
    expect(db.state.relationships).toEqual([])
  })

  it('ends an athlete code from before the pair connected', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z')
    db.state.relationships = [
      { coachId: 'coach', athleteId: 'athlete', status: 'ACTIVE', createdAt }
    ]
    await coachingRepository.removeRelationship('coach', 'athlete')
    expect(db.state.codeUpdates).toEqual([
      {
        where: { athleteId: 'athlete', status: 'PENDING', createdAt: { lt: createdAt } },
        data: { status: 'EXPIRED' }
      }
    ])
  })

  it('approves a new request sent after the disconnect', async () => {
    db.state.relationships = [{ coachId: 'coach', athleteId: 'athlete', status: 'ACTIVE' }]
    await coachingRepository.removeRelationship('coach', 'athlete')
    db.state.requests.push(request('new'))

    await coachingRepository.approveCoachingRequest('coach', 'new')
    expect(db.state.relationships).toMatchObject([{ coachId: 'coach', athleteId: 'athlete' }])
  })

  it('keeps an open request when there was no connection to remove', async () => {
    await expect(coachingRepository.removeRelationship('coach', 'athlete')).resolves.toEqual({
      count: 0
    })
    expect(statusOf('old')).toBe('PENDING')
  })

  it('removes the athlete from the coach private groups when disconnecting', async () => {
    db.state.relationships = [{ coachId: 'coach', athleteId: 'athlete', status: 'ACTIVE' }]

    await coachingRepository.removeRelationship('coach', 'athlete')

    expect(db.state.groupMemberDeletes.slice(0, 1)).toEqual([
      {
        where: {
          athleteId: 'athlete',
          group: { coachId: 'coach', teamId: null }
        }
      }
    ])
  })
})
