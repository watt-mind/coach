import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildMemoryCandidate,
  userMemoryService
} from '../../../../../server/utils/services/userMemoryService'

const { rows } = vi.hoisted(() => ({ rows: [] as any[] }))

vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([key, value]: [string, any]) =>
      value?.in ? value.in.includes(row[key]) : row[key] === value
    )
  // Transactions run one at a time, like callers of the same advisory lock
  let queue: Promise<unknown> = Promise.resolve()
  const client: any = {
    prisma: {
      $executeRaw: vi.fn(),
      $transaction: vi.fn((run: any) => {
        const result = queue.then(() => run(client.prisma))
        queue = result.catch(() => {})
        return result
      }),
      userMemory: {
        findFirst: vi.fn(async ({ where }) => rows.find((row) => matches(row, where)) || null),
        findMany: vi.fn(async ({ where }) => rows.filter((row) => matches(row, where))),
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
        updateMany: vi.fn()
      }
    }
  }
  return client
})

const save = (content: string, extra: Partial<Parameters<typeof buildMemoryCandidate>[0]> = {}) =>
  userMemoryService.saveMemory(
    'u1',
    buildMemoryCandidate({ content, category: 'PREFERENCE', source: 'AUTO', ...extra })
  )

describe('restated prohibitions (CW-609)', () => {
  beforeEach(() => {
    rows.length = 0
  })

  it('updates the memory a reworded prohibition restates', async () => {
    await save('Never mention the Embrunman')

    await save('Do not bring up the Embrun triathlon again', { restatesMemoryId: 'm1' })

    expect(rows).toHaveLength(1)
    expect(rows[0].content).toBe('Do not bring up the Embrun triathlon again')
    expect(rows[0].metadata.previousContents).toEqual(['Never mention the Embrunman'])
  })

  it('keeps one memory when the same content is saved twice at once', async () => {
    await Promise.all([save('Prefers morning sessions'), save('Prefers morning sessions')])

    expect(rows).toHaveLength(1)
  })

  it('keeps two distinct prohibitions', async () => {
    await save('Never mention the Embrunman')
    await save('Never mention my weight')

    expect(rows.map((row) => row.content)).toEqual([
      'Never mention the Embrunman',
      'Never mention my weight'
    ])
  })

  it('does not overwrite a memory that is not a prohibition', async () => {
    await save('Prefers morning sessions')

    await save('Never schedule mornings', { restatesMemoryId: 'm1' })

    expect(rows).toHaveLength(2)
  })

  it('keeps the wording the athlete saved when an extraction restates it', async () => {
    await save('Never mention the Embrunman', { source: 'USER_EXPLICIT' })

    await save('Do not mention Embrun', { restatesMemoryId: 'm1' })

    expect(rows).toHaveLength(1)
    expect(rows[0].content).toBe('Never mention the Embrunman')
  })

  it('keeps prohibitions in the prompt when higher ranked memories fill the limit', async () => {
    await save('Il est interdit d’évoquer l’Embrunman', { confidence: 0.75 })
    for (let index = 0; index < 10; index++) await save(`Likes route ${index}`, { confidence: 1 })

    const { globalBlock } = await userMemoryService.composePromptMemoryBlock({ userId: 'u1' })

    expect(globalBlock).toContain('interdit')
    expect(globalBlock.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(8)
  })
})

describe('forgetting a memory with a comparison', () => {
  it('keeps the opposite instruction', async () => {
    rows.length = 0
    await userMemoryService.saveMemoryCandidates({
      userId: 'u',
      candidates: [buildMemoryCandidate({ content: 'Keep power < 200 W', scope: 'GLOBAL' } as any)]
    })

    await expect(
      userMemoryService.forgetByContent({ userId: 'u', content: 'Keep power > 200 W' })
    ).resolves.toMatchObject({ status: 'not_found' })
  })
})
