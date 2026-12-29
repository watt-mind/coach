import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  ;(error as any).data = err.data
  return error
})

const readBody = vi.fn()
vi.stubGlobal('readBody', readBody)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.context.params[name])

const requireAuth = vi.fn()
const create = vi.fn()
const update = vi.fn()
const findFirst = vi.fn()
const syncEventToIntervals = vi.fn()

vi.mock('../../../../../server/utils/race-day-sessions', () => ({
  clearNewRaceDays: vi.fn(async () => ({ dates: [], queuedRemovals: 0 }))
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth
}))

vi.mock('../../../../../server/utils/repositories/eventRepository', () => ({
  eventRepository: {
    create,
    update
  }
}))

vi.mock('../../../../../server/utils/intervals-sync', () => ({
  syncEventToIntervals
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findFirst
    },
    event: { findUnique: vi.fn(async () => null) },
    user: { findUnique: vi.fn(async () => ({ timezone: 'Asia/Tokyo' })) },
    $transaction: (run: any) =>
      run({
        $queryRaw: async () => [],
        integration: { findFirst },
        event: { findUnique: async () => null },
        goal: { findMany: async () => [] }
      })
  }
}))

describe('POST /api/events', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    requireAuth.mockResolvedValue({ id: 'user-1' })
    findFirst.mockResolvedValue(null)
    create.mockResolvedValue({
      id: 'ev-1',
      title: 'Autumn fondo',
      date: new Date('2026-10-15T12:00:00.000Z'),
      syncStatus: 'LOCAL_ONLY'
    })
  })

  it('creates an event with goal:write auth', async () => {
    readBody.mockResolvedValue({
      title: 'Autumn fondo',
      date: '2026-10-15T12:00:00.000Z',
      type: 'Ride',
      priority: 'A'
    })

    const mod = await import('../../../../../server/api/events/index.post')
    const result = await mod.default({} as any)

    expect(requireAuth).toHaveBeenCalledWith(expect.anything(), ['goal:write'])
    expect(create).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        title: 'Autumn fondo',
        type: 'Ride',
        priority: 'A',
        syncStatus: 'LOCAL_ONLY'
      }),
      expect.anything()
    )
    expect(result).toMatchObject({ success: true, event: { id: 'ev-1' } })
  })

  it('stores the last day of an event over several days (CW-1219)', async () => {
    const mod = await import('../../../../../server/api/events/index.post')
    const post = async (endDate: string) => {
      readBody.mockResolvedValue({ title: 'Tour', date: '2026-05-01T00:00:00.000Z', endDate })
      return mod.default({} as any)
    }

    await post('2026-05-03')
    expect(create.mock.calls[0]![1].endDate).toEqual(new Date('2026-05-03T00:00:00Z'))
    await post('2026-05-01')
    expect(create.mock.calls[1]![1].endDate).toBeNull()
    await expect(post('2026-04-30')).rejects.toMatchObject({ statusCode: 400 })
    await expect(post('9999-05-01')).rejects.toMatchObject({ statusCode: 400 })
    await expect(post('soon')).rejects.toMatchObject({ statusCode: 400 })
    expect(create).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['2027-05-09', '2027-05-09'],
    ['2027-05-09T00:00:00.000Z', '2027-05-09'],
    ['2027-05-09T12:00:00.000Z', '2027-05-09'],
    ['2027-05-09T23:59:59Z', '2027-05-09'],
    ['2027-05-09T23:59:59.999Z', '2027-05-09'],
    ['2027-05-09T00:00:00', '2027-05-09'],
    ['2027-05-09T00:00:00+09:00', '2027-05-09'],
    ['2027-05-08T15:00:00.000Z', '2027-05-09']
  ])('stores the day that %s means for an athlete in Tokyo', async (sent, day) => {
    const { default: handler } = await import('../../../../../server/api/events/index.post')
    readBody.mockResolvedValue({ title: 'Race', date: sent, endDate: sent })
    await handler({} as any)
    expect(create.mock.calls[0]![1]).toMatchObject({ date: new Date(day), endDate: null })

    const { default: change } = await import('../../../../../server/api/events/[id].put')
    update.mockResolvedValue({ id: 'ev-1', date: new Date(day) })
    await change({ context: { params: { id: 'ev-1' } } } as any)
    expect(update.mock.calls[0]![2]).toMatchObject({ date: new Date(day), endDate: null })
  })

  it('keeps omitted race settings on a move and allows explicit clearing', async () => {
    const { default: change } = await import('../../../../../server/api/events/[id].put')
    const move = async (settings: object) => {
      readBody.mockResolvedValue({ title: 'Stage race', date: '2027-05-09', ...settings })
      update.mockResolvedValue({ id: 'ev-1', date: new Date('2027-05-09') })
      await change({ context: { params: { id: 'ev-1' } } } as any)
      return update.mock.lastCall![2]
    }

    const moved = await move({})
    expect(moved.priority).toBeUndefined()
    expect(moved.isVirtual).toBeUndefined()
    expect(moved.isPublic).toBeUndefined()
    expect(await move({ isPublic: false })).toMatchObject({ isPublic: false })
    for (const priority of [null, '']) {
      expect(await move({ priority, isVirtual: false })).toMatchObject({
        priority: null,
        isVirtual: false
      })
    }
    expect(await move({ priority: 'C', isVirtual: true })).toMatchObject({
      priority: 'C',
      isVirtual: true
    })
  })

  it('refuses a day that does not exist', async () => {
    const { default: handler } = await import('../../../../../server/api/events/index.post')
    for (const date of ['2027-02-30', 'soon']) {
      readBody.mockResolvedValue({ title: 'Race', date })
      await expect(handler({} as any)).rejects.toMatchObject({ statusCode: 400 })
    }
    expect(create).not.toHaveBeenCalled()
  })

  it('rejects invalid input', async () => {
    readBody.mockResolvedValue({ title: '' })

    const mod = await import('../../../../../server/api/events/index.post')
    await expect(mod.default({} as any)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Invalid input'
    })
    expect(create).not.toHaveBeenCalled()
  })
})
