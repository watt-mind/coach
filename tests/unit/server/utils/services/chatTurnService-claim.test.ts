import { beforeEach, describe, expect, it, vi } from 'vitest'

import { chatTurnService } from '../../../../../server/utils/services/chatTurnService'

type Row = { id: string; roomId: string; status: string; runId?: string }

// The rows are kept in creation order. Real row locks were checked against PostgreSQL; this fake
// covers the order of the reads and what the claim checks once it holds the room.
const db = vi.hoisted(() => {
  const state = {
    rows: [] as any[],
    lockedRooms: new Set<string>(),
    afterActiveRoomsRead: undefined as undefined | (() => Promise<void>)
  }
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([key, condition]: [string, any]) => {
      if (condition?.in) return condition.in.includes(row[key])
      if (condition?.notIn) return !condition.notIn.includes(row[key])
      return row[key] === condition
    })
  const find = (where: any) => state.rows.filter((row) => matches(row, where))
  const chatTurn = {
    findMany: vi.fn(async ({ where }: any) => {
      const rows = find(where).map((row) => ({ ...row }))
      const pause = state.afterActiveRoomsRead
      state.afterActiveRoomsRead = undefined
      await pause?.()
      return rows
    }),
    findFirst: vi.fn(async ({ where }: any) => find(where)[0] ?? null),
    findUnique: vi.fn(async ({ where }: any) => find(where)[0] ?? null),
    findUniqueOrThrow: vi.fn(async ({ where }: any) => find(where)[0]),
    count: vi.fn(async ({ where }: any) => find(where).length),
    updateMany: vi.fn(async ({ where, data }: any) => {
      const rows = find(where)
      rows.forEach((row) => Object.assign(row, data))
      return { count: rows.length }
    })
  }
  const $queryRaw = vi.fn(async (_sql: TemplateStringsArray, roomId: string) =>
    state.lockedRooms.has(roomId) ? [] : [{ id: roomId }]
  )
  const $transaction = vi.fn((callback: any) => callback({ chatTurn, $queryRaw }))
  return { state, prisma: { chatTurn, $transaction } }
})

vi.mock('../../../../../server/utils/db', () => ({ prisma: db.prisma }))
vi.mock('@sentry/nuxt', () => ({ captureMessage: vi.fn() }))

const row = (id: string, roomId: string, status = 'QUEUED'): Row => ({ id, roomId, status })

describe('claiming queued chat turns', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    db.state.rows = []
    db.state.lockedRooms.clear()
    db.state.afterActiveRoomsRead = undefined
  })

  /** Worker B reads the active rooms, worker A claims, and only then does B pick a turn. */
  async function claimInterleaved() {
    let claimedByA: any
    db.state.afterActiveRoomsRead = async () => {
      claimedByA = await chatTurnService.claimNextQueuedTurn('A')
    }
    const claimedByB = await chatTurnService.claimNextQueuedTurn('B')
    return [claimedByA?.id, claimedByB?.id]
  }

  it('does not claim a second turn in a room that was claimed in the meantime', async () => {
    db.state.rows = [row('t1', 'r1'), row('t2', 'r1')]

    await expect(claimInterleaved()).resolves.toEqual(['t1', undefined])
    expect(db.state.rows.map(({ status }) => status)).toEqual(['RECEIVED', 'QUEUED'])
  })

  it('gives one turn to one worker and lets the other take another room', async () => {
    db.state.rows = [row('t1', 'r1'), row('t2', 'r2')]

    await expect(claimInterleaved()).resolves.toEqual(['t1', 't2'])
  })

  it.each(['RECEIVED', 'RUNNING', 'STREAMING', 'WAITING_FOR_TOOLS'])(
    'waits for a %s turn that appeared after the active rooms were read',
    async (status) => {
      db.state.rows = [row('t1', 'r1'), row('t2', 'r1')]
      db.state.afterActiveRoomsRead = async () => {
        db.state.rows[0].status = status
      }

      await expect(chatTurnService.claimNextQueuedTurn('B')).resolves.toBeNull()

      db.state.rows[0].status = 'COMPLETED'
      await expect(chatTurnService.claimNextQueuedTurn('B')).resolves.toMatchObject({ id: 't2' })
    }
  )

  it('moves on to another room while one is locked', async () => {
    db.state.rows = [row('t1', 'r1'), row('t2', 'r2')]
    db.state.lockedRooms.add('r1')

    await expect(chatTurnService.claimNextQueuedTurn('A')).resolves.toMatchObject({ id: 't2' })
  })

  it('retries after a database error and gives up after a fixed number of attempts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.state.rows = [row('t1', 'r1')]
    db.prisma.$transaction.mockRejectedValueOnce(new Error('connection lost'))
    await expect(chatTurnService.claimNextQueuedTurn('A')).resolves.toMatchObject({ id: 't1' })

    db.state.rows = [row('t1', 'r1')]
    db.prisma.$transaction.mockClear()
    for (let i = 0; i < 5; i += 1) {
      db.prisma.$transaction.mockRejectedValueOnce(new Error('connection lost'))
    }
    await expect(chatTurnService.claimNextQueuedTurn('A')).resolves.toBeNull()
    expect(db.prisma.$transaction).toHaveBeenCalledTimes(5)
  })

  it('keeps the claim of a worker that was faster than the enqueue', async () => {
    db.state.rows = [row('t1', 'r1')]
    const claimed = await chatTurnService.claimNextQueuedTurn('A')

    await expect(chatTurnService.enqueueTurn('t1', 'user-1')).resolves.toMatchObject({
      status: 'RECEIVED'
    })
    expect(db.state.rows[0]).toMatchObject({ status: 'RECEIVED', runId: claimed!.runId })
  })
})
