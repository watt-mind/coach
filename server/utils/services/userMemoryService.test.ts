import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMocks = vi.hoisted(() => ({
  userMemoryFindMany: vi.fn(),
  userMemoryFindFirst: vi.fn(),
  userMemoryCreate: vi.fn(),
  userMemoryUpdate: vi.fn(),
  userMemoryUpdateMany: vi.fn(),
  chatRoomFindFirst: vi.fn(),
  executeRaw: vi.fn()
}))

vi.mock('../db', () => {
  const prisma: any = {
    $executeRaw: prismaMocks.executeRaw,
    $transaction: vi.fn(async (run: any) => run(prisma)),
    userMemory: {
      findMany: prismaMocks.userMemoryFindMany,
      findFirst: prismaMocks.userMemoryFindFirst,
      create: prismaMocks.userMemoryCreate,
      update: prismaMocks.userMemoryUpdate,
      updateMany: prismaMocks.userMemoryUpdateMany
    },
    chatRoom: {
      findFirst: prismaMocks.chatRoomFindFirst
    }
  }
  return { prisma }
})

const { buildMemoryCandidate, isSameMemory, normalizeMemoryKey, userMemoryService } =
  await import('./userMemoryService')

describe('userMemoryService helpers', () => {
  beforeEach(() => {
    prismaMocks.userMemoryFindMany.mockReset()
    prismaMocks.userMemoryFindFirst.mockReset()
    prismaMocks.userMemoryCreate.mockReset()
    prismaMocks.userMemoryUpdate.mockReset()
    prismaMocks.userMemoryUpdateMany.mockReset()
    prismaMocks.chatRoomFindFirst.mockReset()
  })

  it('normalizes memory keys consistently', () => {
    expect(normalizeMemoryKey('  I Prefer Morning Workouts!!  ')).toBe('i prefer morning workouts')
  })

  it.each([
    ['Chinese', '我喜欢早上训练', '我的膝盖有旧伤'],
    ['Cyrillic', 'Я тренируюсь утром', 'У меня болит колено'],
    ['emoji-only', '🚴', '🏊'],
    ['accented', 'né', 'nó']
  ])('keeps different %s memories under different keys (CW-897)', (_label, first, second) => {
    const keys = [first, second].map(normalizeMemoryKey)

    expect(keys.every(Boolean)).toBe(true)
    expect(keys[0]).not.toBe(keys[1])
  })

  it.each([
    ['Run < 5 km, walk 2 km', 'Run 5 km, walk < 2 km', false],
    ['Ride at 200 W, max >300 W', 'Ride at >200 W, max 300 W', false],
    ['Run < 5 km, walk 2 km', 'run <5 km; walk 2 km.', true]
  ])('compares "%s" with "%s"', (first, second, same) => {
    const [left, right] = [first, second].map((content) =>
      buildMemoryCandidate({ content, source: 'AUTO' })
    )
    expect(left!.normalizedKey).toBe(right!.normalizedKey)
    expect(isSameMemory(left!, right!)).toBe(same)
  })

  it('keeps one record when a non-Latin memory is repeated (CW-897)', async () => {
    const rows: any[] = []
    prismaMocks.userMemoryFindMany.mockImplementation(async ({ where }: any) =>
      rows.filter((row) => row.normalizedKey === where.normalizedKey)
    )
    prismaMocks.userMemoryCreate.mockImplementation(async ({ data }: any) => {
      const row = { id: `m${rows.length}`, ...data }
      rows.push(row)
      return row
    })
    prismaMocks.userMemoryUpdate.mockImplementation(async ({ where, data }: any) =>
      Object.assign(
        rows.find((row) => row.id === where.id),
        data
      )
    )

    for (const content of ['我喜欢早上训练', '我的膝盖有旧伤', '我喜欢早上训练。']) {
      await userMemoryService.saveMemory(
        'user_1',
        buildMemoryCandidate({ content, source: 'USER_EXPLICIT' })
      )
    }

    expect(rows.map((row) => row.content)).toEqual(['我喜欢早上训练。', '我的膝盖有旧伤'])
  })

  it('builds sensitive memory candidates for injury-like content', () => {
    const candidate = buildMemoryCandidate({
      content: 'I have recurring knee pain after long runs.',
      source: 'USER_EXPLICIT'
    })

    expect(candidate.category).toBe('CONSTRAINT')
    expect(candidate.sensitive).toBe(true)
  })
})

describe('userMemoryService prompt composition', () => {
  beforeEach(() => {
    prismaMocks.userMemoryFindMany.mockReset()
    prismaMocks.userMemoryUpdateMany.mockReset()
  })

  it('omits memory blocks when memory is disabled', async () => {
    const result = await userMemoryService.composePromptMemoryBlock({
      userId: 'user_1',
      roomId: 'room_1',
      memoryEnabled: false
    })

    expect(result).toEqual({
      globalBlock: '',
      roomBlock: ''
    })
    expect(prismaMocks.userMemoryFindMany).not.toHaveBeenCalled()
  })

  it('composes ranked global and room memory blocks', async () => {
    prismaMocks.userMemoryFindMany
      .mockResolvedValueOnce([
        {
          id: 'global_1',
          scope: 'GLOBAL',
          content: 'User prefers morning workouts.',
          confidence: 0.9,
          pinned: false,
          updatedAt: new Date('2026-03-17T08:00:00Z'),
          lastConfirmedAt: null
        },
        {
          id: 'global_2',
          scope: 'GLOBAL',
          content: 'Keep replies concise.',
          confidence: 0.8,
          pinned: true,
          updatedAt: new Date('2026-03-16T08:00:00Z'),
          lastConfirmedAt: null
        }
      ])
      .mockResolvedValueOnce([
        {
          id: 'room_1',
          scope: 'ROOM',
          content: 'This chat is focused on marathon tapering.',
          confidence: 0.88,
          pinned: false,
          updatedAt: new Date('2026-03-17T09:00:00Z'),
          lastConfirmedAt: null
        }
      ])
    prismaMocks.executeRaw.mockClear()

    const result = await userMemoryService.composePromptMemoryBlock({
      userId: 'user_1',
      roomId: 'room_123',
      memoryEnabled: true
    })

    expect(result.globalBlock).toContain('## Cross-Chat Memory')
    expect(result.globalBlock).toContain('Keep replies concise.')
    expect(result.globalBlock).toContain('User prefers morning workouts.')
    expect(result.roomBlock).toContain('## This Chat Memory')
    expect(result.roomBlock).toContain('This chat is focused on marathon tapering.')
    expect(prismaMocks.executeRaw).toHaveBeenCalledOnce()
    expect(prismaMocks.executeRaw.mock.lastCall![2]).toEqual(['global_2', 'global_1', 'room_1'])
  })

  it('expires a TEMPORARY memory that is used daily but never reconfirmed (CW-1018)', async () => {
    const start = new Date('2026-03-01T08:00:00Z')
    const row = {
      id: 'temp_1',
      category: 'TEMPORARY',
      content: 'Legs are sore this week.',
      confidence: 0.9,
      pinned: false,
      updatedAt: start,
      lastConfirmedAt: null,
      lastUsedAt: null as Date | null
    }
    prismaMocks.userMemoryFindMany.mockImplementation(async () => [{ ...row }])
    // Raw SQL changes only the columns it names, unlike Prisma's @updatedAt.
    prismaMocks.executeRaw.mockImplementation(async (sql: TemplateStringsArray, usedAt: Date) => {
      expect(sql.join('?')).not.toContain('updatedAt')
      row.lastUsedAt = usedAt
      return 1
    })

    vi.useFakeTimers()
    try {
      const included: boolean[] = []
      for (let day = 1; day <= 31; day++) {
        vi.setSystemTime(start.getTime() + day * 24 * 60 * 60 * 1000)
        const { globalBlock } = await userMemoryService.composePromptMemoryBlock({
          userId: 'user_1'
        })
        included.push(globalBlock.includes(row.content))
      }

      expect(included).toEqual([...Array(30).fill(true), false])
      expect(row.lastUsedAt).toEqual(new Date('2026-03-31T08:00:00Z'))
      expect(row.updatedAt).toEqual(start)
    } finally {
      vi.useRealTimers()
    }
  })
})
