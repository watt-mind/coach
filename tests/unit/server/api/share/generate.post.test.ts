import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({ public: { siteUrl: 'https://coachwatts.com' } })
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getById: async () => ({ id: 'resource-1' }) }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {}
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {}
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)
vi.stubGlobal('useRuntimeConfig', () => ({ public: { siteUrl: 'https://coachwatts.com' } }))

const DAY = 24 * 60 * 60
const NOW = new Date('2026-06-01T00:00:00.000Z')
const inDays = (days: number) => new Date(NOW.getTime() + days * DAY * 1000)

type Token = {
  userId: string
  resourceType: string
  resourceId: string
  accessMode: string
  token: string
  expiresAt: Date | null
  createdAt: Date
}
let tokens: Token[]

function add(token: string, expiresAt: Date | null, overrides: Partial<Token> = {}) {
  tokens.push({
    userId: 'user-1',
    resourceType: 'WORKOUT',
    resourceId: 'resource-1',
    accessMode: 'PREVIEW',
    token,
    expiresAt,
    createdAt: new Date(NOW.getTime() - 1000 + tokens.length),
    ...overrides
  })
}
const expiryOf = (token: string) => tokens.find((row) => row.token === token)!.expiresAt

const matches = (row: any, { OR, ...where }: any) =>
  Object.entries(where).every(([key, value]) => row[key] === value) &&
  OR.some(({ expiresAt }: any) =>
    expiresAt === null ? row.expiresAt === null : row.expiresAt && row.expiresAt > expiresAt.gt
  )
const shareToken = {
  findFirst: async ({ where }: any) =>
    tokens
      .filter((row) => matches(row, where))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
  updateMany: async ({ where, data }: any) => {
    tokens.filter((row) => matches(row, where)).forEach((row) => Object.assign(row, data))
  },
  create: async ({ data }: any) => {
    add('created', data.expiresAt, data)
    return tokens.at(-1)
  }
}
const $transaction = vi.fn(async (work: any) => work({ shareToken }))
vi.stubGlobal('prisma', {
  shareToken,
  $transaction,
  trainingPlan: { findFirst: async () => ({ id: 'resource-1' }) }
})

async function share(body: Record<string, unknown>) {
  const { default: handler } = await import('../../../../../server/api/share/generate.post')
  return handler({
    body: { resourceType: 'WORKOUT', resourceId: 'resource-1', ...body }
  } as any)
}

describe('POST /api/share/generate expiry', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    $transaction.mockClear()
    tokens = []
  })

  it.each([
    ['shortens', null, DAY, inDays(1)],
    ['extends', inDays(1), 30 * DAY, inDays(30)],
    ['removes', inDays(1), null, null]
  ])('%s the expiry of the existing link', async (_name, current, expiresIn, expected) => {
    add('original', current)

    await expect(share({ expiresIn, forceNew: true })).resolves.toEqual({
      token: 'original',
      url: 'https://coachwatts.com/share/workouts/original'
    })
    expect(tokens).toHaveLength(1)
    expect(expiryOf('original')).toEqual(expected)
  })

  it('updates every active link in one transaction and returns the newest', async () => {
    add('first', null)
    add('second', inDays(7))

    await expect(share({ expiresIn: DAY, forceNew: true })).resolves.toMatchObject({
      token: 'second'
    })
    expect(expiryOf('first')).toEqual(inDays(1))
    expect(expiryOf('second')).toEqual(inDays(1))
    expect($transaction).toHaveBeenCalledTimes(1)
  })

  it('creates a link when only expired ones exist, leaving those expired', async () => {
    add('expired', inDays(-1))

    await expect(share({ expiresIn: DAY, forceNew: true })).resolves.toMatchObject({
      token: 'created'
    })
    expect(expiryOf('expired')).toEqual(inDays(-1))
    expect(expiryOf('created')).toEqual(inDays(1))
  })

  it('leaves unrelated tokens untouched', async () => {
    add('original', null)
    add('other-user', null, { userId: 'user-2' })
    add('other-resource', null, { resourceId: 'resource-2' })
    add('telegram', null, { resourceType: 'TELEGRAM_LINK' })
    add('other-mode', null, { accessMode: 'FULL' })

    await expect(share({ expiresIn: DAY, forceNew: true })).resolves.toMatchObject({
      token: 'original'
    })
    for (const token of ['other-user', 'other-resource', 'telegram', 'other-mode']) {
      expect(expiryOf(token)).toBeNull()
    }
  })

  it('only updates full-access links of a training plan', async () => {
    add('full', null, { resourceType: 'TRAINING_PLAN', accessMode: 'FULL' })
    add('preview', null, { resourceType: 'TRAINING_PLAN' })

    await expect(
      share({ resourceType: 'TRAINING_PLAN', expiresIn: DAY, forceNew: true })
    ).resolves.toMatchObject({ token: 'full' })
    expect(expiryOf('full')).toEqual(inDays(1))
    expect(expiryOf('preview')).toBeNull()
  })

  it('returns the active link unchanged without forceNew', async () => {
    add('original', inDays(7))

    await expect(share({ expiresIn: DAY })).resolves.toMatchObject({ token: 'original' })
    expect(expiryOf('original')).toEqual(inDays(7))
  })
})
