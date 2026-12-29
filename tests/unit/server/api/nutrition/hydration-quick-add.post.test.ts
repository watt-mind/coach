import { beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../../../../../server/utils/repositories/nutritionRepository'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  return error
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../../server/utils/repositories/nutritionRepository')
    >()
  return {
    ...actual,
    nutritionRepository: {
      getByDate: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateWithVersionCheck: vi.fn()
    }
  }
})

vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'America/New_York')
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/nutrition/hydration-quick-add.post')
  return mod.default
}

describe('POST /api/nutrition/hydration-quick-add', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
  })

  it('merges the new snack and the recalculated waterMl into a single version-checked write', async () => {
    const existing = {
      id: 'n1',
      updatedAt: new Date('2026-07-21T10:00:00Z'),
      waterMl: 200,
      snacks: [{ id: 'existing', name: 'Water', water_ml: 200, calories: 0 }]
    }
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(existing as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue({
      id: 'n1',
      waterMl: 500
    } as any)

    const handler = await getHandler()
    const result = await handler({
      context: {},
      body: { date: '2026-07-21', volumeMl: 300 }
    } as any)

    expect(nutritionRepository.update).not.toHaveBeenCalled()
    expect(nutritionRepository.updateWithVersionCheck).toHaveBeenCalledTimes(1)
    const [id, updatedAt, data] = vi.mocked(nutritionRepository.updateWithVersionCheck).mock
      .calls[0]!
    expect(id).toBe('n1')
    expect(updatedAt).toBe(existing.updatedAt)
    expect(data.snacks).toHaveLength(2)
    // Comes on top of the total of a later sync (CW-1277)
    expect((data.snacks as any[])[1]).toMatchObject({ addsToSyncedTotal: true })
    expect((result as any).totalWaterMl).toBe(500)
  })

  it('returns a 409 conflict instead of silently dropping a concurrent quick-add', async () => {
    const existing = {
      id: 'n1',
      updatedAt: new Date('2026-07-21T10:00:00Z'),
      waterMl: 200,
      snacks: []
    }
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(existing as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(
      CONCURRENT_UPDATE_CONFLICT
    )

    const handler = await getHandler()
    await expect(
      handler({
        context: {},
        body: { date: '2026-07-21', volumeMl: 300 }
      } as any)
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  it.each([
    // 21:30 in New York, on the 21st
    ['today', '2026-07-21', '2026-07-22T01:30:00.000Z'],
    ['an earlier day', '2026-07-19', '2026-07-20T01:30:00.000Z']
  ])('puts water for %s on that day', async (_name, date, loggedAt) => {
    vi.useFakeTimers({ now: new Date('2026-07-22T01:30:00Z'), toFake: ['Date'] })
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1' } as any)
    try {
      const handler = await getHandler()
      await handler({ context: {}, body: { date, volumeMl: 300 } } as any)
    } finally {
      vi.useRealTimers()
    }
    const [data] = vi.mocked(nutritionRepository.create).mock.calls[0]! as any
    expect(data.snacks[0].logged_at).toBe(loggedAt)
    expect(data.snacks[0]).toMatchObject({ amount: 300, unit: 'ml' })
  })

  it('adds water with the same id only once (CW-1428)', async () => {
    const id = '7b0d0c5e-3f0f-4d0e-9a56-0f0a4a4f5a11'
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1', waterMl: 300 } as any)
    const handler = await getHandler()
    const send = () =>
      handler({ context: {}, body: { date: '2026-07-21', volumeMl: 300, id } } as any)
    await send()

    const [{ snacks }] = vi.mocked(nutritionRepository.create).mock.calls[0]! as any
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      id: 'n1',
      waterMl: 300,
      snacks
    } as any)
    await expect(send()).resolves.toMatchObject({ success: true, totalWaterMl: 300 })
    expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
  })

  it('adds nothing when the water was deleted before a late retry (CW-1602)', async () => {
    const id = '7b0d0c5e-3f0f-4d0e-9a56-0f0a4a4f5a11'
    const day = { id: 'n1', waterMl: 0, snacks: [], rawJson: { deletedEntries: [id] } }
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(day as any)
    const handler = await getHandler()

    await expect(
      handler({ context: {}, body: { date: '2026-07-21', volumeMl: 250, id } } as any)
    ).resolves.toMatchObject({ success: true, totalWaterMl: 0 })
    expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
  })

  it('keeps a synced water total that has no items behind it (CW-1271)', async () => {
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      id: 'n1',
      updatedAt: new Date('2026-07-21T10:00:00Z'),
      waterMl: 1200,
      snacks: []
    } as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue({ id: 'n1' } as any)

    const handler = await getHandler()
    await handler({ context: {}, body: { date: '2026-07-21', volumeMl: 300 } } as any)

    const [, , data] = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]!
    expect(data.waterMl).toBe(1500)
  })

  it.each(['breakfast', 'lunch', 'dinner'])(
    'adds nothing when the entry was moved to %s and is sent again',
    async (meal) => {
      const id = '7b0d0c5e-3f0f-4d0e-9a56-0f0a4a4f5a11'
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
        id: 'n1',
        waterMl: 250,
        snacks: [],
        [meal]: [{ id, name: 'Water', water_ml: 250 }]
      } as any)
      const handler = await getHandler()

      await expect(
        handler({ context: {}, body: { date: '2026-07-21', volumeMl: 250, id } } as any)
      ).resolves.toMatchObject({ success: true, totalWaterMl: 250 })
      expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
    }
  )
})
