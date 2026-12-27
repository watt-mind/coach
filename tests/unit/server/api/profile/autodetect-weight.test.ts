import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { email: 'a@example.com' } }))
}))
vi.mock('../../../../../server/utils/services/intervalsService', () => ({
  IntervalsService: { getAthleteProfile: vi.fn(async () => ({ weight: 70 })) }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: vi.fn(async () => []) }
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('prisma', {
  user: {
    findUnique: vi.fn(async () => ({
      id: 'user-1',
      weight: 72,
      weightUnits: 'Pounds',
      integrations: [{ provider: 'intervals', settings: null }]
    }))
  }
})

describe('profile autodetection of weight', () => {
  it('returns kilograms whatever unit the athlete prefers', async () => {
    const handler = (await import('../../../../../server/api/profile/autodetect.post'))
      .default as any
    expect((await handler({})).detected).toEqual({ weight: 70 })
  })
})
