import { beforeAll, describe, expect, it, vi } from 'vitest'

const zones = (pace: number) => [
  { name: 'Z1', min: 0, max: Number((pace * 0.8).toFixed(2)) },
  { name: 'Z2', min: Number((pace * 0.8).toFixed(2)), max: Number((pace * 1.1).toFixed(2)) }
]
const stored = {
  id: 's1',
  source: 'intervals',
  externalId: '1',
  thresholdPace: 3,
  paceZones: zones(3)
}
const provider = vi.hoisted(() => ({ profile: {} as any }))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { email: 'a@example.com' } }))
}))
vi.mock('../../../../../server/utils/services/intervalsService', () => ({
  IntervalsService: { getAthleteProfile: vi.fn(async () => provider.profile) }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: vi.fn(async () => [stored]) }
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('prisma', {
  user: {
    findUnique: vi.fn(async () => ({
      id: 'user-1',
      integrations: [{ provider: 'intervals', settings: null }]
    }))
  }
})

describe('profile autodetection of pace', () => {
  let handler: any
  beforeAll(async () => {
    handler = (await import('../../../../../server/api/profile/autodetect.post')).default
  })

  const detect = async (pace: number) => {
    provider.profile = {
      sportSettings: [{ externalId: '1', thresholdPace: pace, paceZones: zones(pace) }]
    }
    return (await handler({})).diff.sportSettings
  }

  it('reports a new threshold pace', async () => {
    expect(await detect(3.3)).toMatchObject([{ id: 's1', thresholdPace: 3.3 }])
  })

  it('reports an indoor FTP that changed on its own (CW-1501)', async () => {
    provider.profile = { sportSettings: [{ externalId: '1', indoorFtp: 200 }] }
    expect((await handler({})).diff.sportSettings).toMatchObject([{ id: 's1', indoorFtp: 200 }])
  })

  it('reports nothing for the pace on record', async () => {
    expect(await detect(3)).toBeUndefined()
  })
})
