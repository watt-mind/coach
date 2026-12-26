import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildMemoryCandidate,
  userMemoryService
} from '../../../../../server/utils/services/userMemoryService'
import { prisma } from '../../../../../server/utils/db'

const { rows } = vi.hoisted(() => ({ rows: [] as any[] }))

vi.mock('../../../../../server/utils/db', () => {
  const order = ['ACTIVE', 'ARCHIVED', 'DELETED']
  const prisma: any = {
    $executeRaw: vi.fn(),
    $transaction: vi.fn((run: any) => run(prisma)),
    userMemory: {
      findFirst: vi.fn(async ({ where }) => rows.find((row) => row.id === where.id) || null),
      findMany: vi.fn(async ({ where }) =>
        rows
          .filter(
            (row) => where.normalizedKey === undefined || row.normalizedKey === where.normalizedKey
          )
          .filter((row) => where.status !== 'ACTIVE' || row.status === 'ACTIVE')
          .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
      ),
      create: vi.fn(async ({ data }) => {
        const row = { id: `m${rows.length + 1}`, updatedAt: new Date(), ...data }
        rows.push(row)
        return row
      }),
      update: vi.fn(async ({ where, data }) =>
        Object.assign(
          rows.find((row) => row.id === where.id),
          data
        )
      )
    }
  }
  return { prisma }
})

const start = 'On weekdays I can only train before work, because the children have to be at '
const long = (end: string) => `${start.repeat(2)}${end}`

const save = (content: string, extra: Partial<Parameters<typeof buildMemoryCandidate>[0]> = {}) =>
  userMemoryService.saveMemoryCandidates({
    userId: 'u1',
    candidates: [buildMemoryCandidate({ content, source: 'AUTO', ...extra })]
  })

beforeEach(() => {
  rows.length = 0
})

it('lists no global memories as those of a room when there is no room (CW-1411)', async () => {
  await userMemoryService.listMemories({ userId: 'u1', scope: 'ROOM', visibleInRoom: null })

  expect(vi.mocked(prisma.userMemory.findMany).mock.calls.at(-1)![0]!.where).toMatchObject({
    scope: 'ROOM',
    AND: [{ scope: 'GLOBAL' }]
  })
})

describe('memories with the same first 120 characters (CW-1411)', () => {
  it('keeps both, and updates each one when it is repeated', async () => {
    await save(long('school at eight'))
    await save(long('the pool at nine'))
    expect(rows[0].normalizedKey).toBe(rows[1].normalizedKey)

    await save(long('School at eight!'))

    expect(rows.map((row) => row.content)).toEqual([
      long('School at eight!'),
      long('the pool at nine')
    ])
  })

  it('forgets only the one that was meant', async () => {
    await save(long('school at eight'))
    await save(long('the pool at nine'))

    const result = await userMemoryService.forgetByContent({
      userId: 'u1',
      content: long('the pool at nine')
    })

    expect(result.status).toBe('archived')
    expect(rows.map((row) => row.status)).toEqual(['ACTIVE', 'ARCHIVED'])
  })
})

describe('memories that the athlete removed (CW-1411)', () => {
  it.each(['ARCHIVED', 'DELETED'])('stay removed (%s) after an extraction', async (status) => {
    await save('Hates the treadmill')
    rows[0].status = status

    expect(await save('Hates the treadmill')).toEqual([])
    expect(await save('Hates the treadmill', { scope: 'ROOM', roomId: 'r1' })).toEqual([])

    expect(rows.map((row) => row.status)).toEqual([status])
  })

  it('come back when the athlete saves them again', async () => {
    await save('Hates the treadmill')
    rows[0].status = 'ARCHIVED'

    await save('Hates the treadmill', { source: 'USER_EXPLICIT' })

    expect(rows.map((row) => row.status)).toEqual(['ACTIVE'])
  })

  it('do not block what another chat says about itself', async () => {
    await save('Taper chat', { scope: 'ROOM', roomId: 'r1' })
    rows[0].status = 'ARCHIVED'

    await save('Taper chat', { scope: 'ROOM', roomId: 'r2' })

    expect(rows.map((row) => row.status)).toEqual(['ARCHIVED', 'ACTIVE'])
  })
})
