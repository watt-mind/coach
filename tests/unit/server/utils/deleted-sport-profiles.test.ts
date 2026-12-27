import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import { sportSettingsRepository } from '../../../../server/utils/repositories/sportSettingsRepository'
import {
  restoreDeletedSportProfiles,
  withoutDeletedSportProfiles
} from '../../../../server/utils/deleted-sport-profiles'

vi.mock('../../../../server/utils/db', () => {
  const integration = { findUnique: vi.fn(), update: vi.fn() }
  // The locked row holds what `findUnique` is set to return
  const $queryRaw = async () => [await integration.findUnique()].filter(Boolean)
  return {
    prisma: {
      sportSettings: { findMany: vi.fn(), deleteMany: vi.fn() },
      user: { update: vi.fn() },
      integration,
      $transaction: async (run: any) =>
        Array.isArray(run) ? Promise.all(run) : run({ $queryRaw, integration })
    }
  }
})

describe('deleted Intervals.icu sport profiles', () => {
  beforeEach(() => vi.resetAllMocks())

  it('are remembered on the integration and left out of later syncs', async () => {
    vi.mocked(prisma.sportSettings.findMany).mockResolvedValue([{ externalId: 'run' }] as any)
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      settings: { readinessScale: 'STANDARD', deletedSportProfileIds: ['swim'] }
    } as any)

    await sportSettingsRepository.deleteSettings('user-1', ['s-1'])

    const { data } = vi.mocked(prisma.integration.update).mock.calls[0]![0]
    expect(data.settings).toEqual({
      readinessScale: 'STANDARD',
      deletedSportProfileIds: ['swim', 'run']
    })
    expect(
      withoutDeletedSportProfiles([{ externalId: 'run' }, { externalId: 'ride' }], data.settings)
    ).toEqual([{ externalId: 'ride' }])
  })

  it('can be restored, keeping the other integration settings', async () => {
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      settings: { readinessScale: 'STANDARD', deletedSportProfileIds: ['swim'] }
    } as any)

    await restoreDeletedSportProfiles('user-1')

    expect(vi.mocked(prisma.integration.update).mock.calls[0]![0].data.settings).toEqual({
      readinessScale: 'STANDARD'
    })
  })
})
