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
      ),
      deleteMany: vi.fn(async ({ where }) => {
        const kept = rows.filter((row) => !where.id.in.includes(row.id))
        rows.splice(0, rows.length, ...kept)
      })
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

describe('memories that an extraction finds again (CW-1437)', () => {
  const rule = 'Never schedule runs on Friday'

  it.each(['USER_EXPLICIT', 'MANUAL_UI'] as const)(
    'only confirms what the athlete saved (%s)',
    async (source) => {
      await save(rule, { source, category: 'CONSTRAINT' })

      await save('never schedule runs on friday!', { category: 'TEMPORARY' })

      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ content: rule, source, category: 'CONSTRAINT' })
      expect(rows[0].lastConfirmedAt).toBeInstanceOf(Date)
    }
  )

  it('does not make an extracted lasting memory temporary', async () => {
    await save(rule, { category: 'TEMPORARY' })
    await save(rule, { category: 'CONSTRAINT' })
    expect(rows[0].category).toBe('CONSTRAINT')

    await save(rule, { category: 'TEMPORARY' })
    expect(rows[0].category).toBe('CONSTRAINT')
  })
})

describe('facts that a newer statement makes untrue (CW-1543)', () => {
  const state = (content: string, statedAt: string, extra: any = {}) =>
    save(content, {
      category: 'PROFILE',
      metadata: { sourceMessageIds: [content], statedAt },
      ...extra
    })
  const contradicts = { contradictsMemoryId: 'm1' }

  it('replaces the older fact, and never the newer one', async () => {
    await state('Owns an indoor bike', '2026-03-01T10:00:00Z')

    await state('Does not own an indoor bike', '2026-03-05T10:00:00Z', contradicts)
    // The summary reads the first message once more.
    await state('Has an indoor bike', '2026-03-01T10:00:00Z', contradicts)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      content: 'Does not own an indoor bike',
      metadata: {
        sourceMessageIds: ['Does not own an indoor bike'],
        previousContents: ['Owns an indoor bike']
      }
    })
  })

  it.each([
    ['entered', { source: 'USER_EXPLICIT' }],
    ['pinned', { pinned: true }]
  ])('keeps a fact that the athlete %s', async (_label, extra) => {
    await state('Owns an indoor bike', '2026-03-01T10:00:00Z', extra)

    await state('Does not own an indoor bike', '2026-03-05T10:00:00Z', contradicts)

    expect(rows.map((row) => row.content)).toEqual([
      'Owns an indoor bike',
      'Does not own an indoor bike'
    ])
  })

  it('keeps a prohibition', async () => {
    await state('Never suggest runs', '2026-03-01T10:00:00Z', { category: 'PREFERENCE' })

    await state('Runs are fine', '2026-03-05T10:00:00Z', contradicts)

    expect(rows).toHaveLength(2)
  })

  it.each([
    ['sensitive', { sensitive: true }],
    ['a constraint', { category: 'CONSTRAINT' }]
  ])('keeps a fact that is %s beside the new one', async (_label, extra) => {
    await state('Reacts badly to nuts', '2026-03-01T10:00:00Z', extra)

    await state('Ate a nut bar', '2026-03-05T10:00:00Z', contradicts)

    expect(rows.map((row) => row.content)).toEqual(['Reacts badly to nuts', 'Ate a nut bar'])
  })

  it('saves both facts of one message that replace the same one', async () => {
    await state('Lives in Berlin and rides daily', '2026-03-01T10:00:00Z')

    await state('Lives in Rome', '2026-03-05T10:00:00Z', contradicts)
    await state('Rides on weekends', '2026-03-05T10:00:00Z', contradicts)

    expect(rows.map((row) => row.content)).toEqual(['Lives in Rome', 'Rides on weekends'])
  })
})

describe('facts of messages that were edited or deleted (CW-1543)', () => {
  const state = (content: string, id: string | null, day: number, extra: any = {}) =>
    save(content, {
      category: 'PROFILE',
      metadata: {
        ...(id ? { sourceMessageIds: [id] } : {}),
        statedAt: `2026-03-0${day}T10:00:00.000Z`
      },
      ...extra
    })
  const remove = (...ids: string[]) =>
    userMemoryService.removeFactsOfMessages(prisma as any, 'u1', ids)

  it('keeps a fact as long as one of its messages is there', async () => {
    await state('Owns a bike', 'q1', 1)
    await state('Owns a bike', 'q2', 2)

    await remove('q2')
    expect(rows).toHaveLength(1)

    await remove('q1')
    expect(rows).toHaveLength(0)
  })

  it('keeps a fact from before messages were noted, also when it was repeated', async () => {
    await save('Owns a bike', { category: 'PROFILE', metadata: { extraction: 'llm' } })
    await state('Owns a bike', 'q2', 2)

    await remove('q2')

    expect(rows).toHaveLength(1)
  })

  it('brings back the fact that the removed message had replaced', async () => {
    await state('Owns a bike', 'q1', 1)
    await state('Sold the bike', 'q2', 2, { contradictsMemoryId: 'm1' })
    await state('Has a new bike', 'q3', 3, { contradictsMemoryId: 'm1' })

    await remove('q2', 'q3')

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      content: 'Owns a bike',
      metadata: { sourceMessageIds: ['q1'], statedAt: '2026-03-01T10:00:00.000Z' }
    })
  })

  it.each([
    ['its own dates', false, '2026-02-02T00:00:00.000Z'],
    ['the day it was said, when it was kept without dates', true, '2026-03-01T10:00:00.000Z']
  ])('brings back a fact with %s', async (_name, isOld, updatedAt) => {
    await state('I am travelling this week', 'q1', 1, { category: 'TEMPORARY' })
    rows[0].updatedAt = new Date('2026-02-02T00:00:00.000Z')
    await state('Back home', 'q2', 2, { category: 'TEMPORARY', contradictsMemoryId: 'm1' })
    if (isOld) delete rows[0].metadata.replacedFact.updatedAt

    await remove('q2')

    expect(rows[0].content).toBe('I am travelling this week')
    expect(new Date(rows[0].updatedAt).toISOString()).toBe(updatedAt)
    expect(rows[0].lastConfirmedAt).toBeNull()
  })

  it('keeps an allergy of a later message that only goes with an earlier edit', async () => {
    await state('Reacts badly to nuts', 'q2', 1, { sensitive: true })
    await state('Owns a bike', 'q3', 1)

    await userMemoryService.removeFactsOfMessages(prisma as any, 'u1', ['q1'], ['q2', 'q3'])
    expect(rows.map((row) => row.content)).toEqual(['Reacts badly to nuts'])
  })

  it('does not bring back a replaced fact whose own message was edited first', async () => {
    await state('Trains on Tuesdays', 'a', 1)
    await state('Trains on Thursdays', 'b', 2, { contradictsMemoryId: 'm1' })

    await remove('a')
    expect(rows[0]).toMatchObject({ content: 'Trains on Thursdays' })
    expect(rows[0].metadata).not.toHaveProperty('replacedFact')

    await remove('b')
    expect(rows).toHaveLength(0)
  })

  it('clears an edited message from deeper down the replacement history', async () => {
    await state('Trains on Mondays', 'a', 1)
    await state('Trains on Tuesdays', 'b', 2, { contradictsMemoryId: 'm1' })
    await state('Trains on Thursdays', 'c', 3, { contradictsMemoryId: 'm1' })

    await remove('a')
    await remove('c')
    expect(rows[0]).toMatchObject({ content: 'Trains on Tuesdays' })

    await remove('b')
    expect(rows).toHaveLength(0)
  })

  it('removes an allergy when its own message is edited', async () => {
    await state('Reacts badly to nuts', 'q2', 1, { sensitive: true })

    await remove('q2')

    expect(rows).toHaveLength(0)
  })
})
