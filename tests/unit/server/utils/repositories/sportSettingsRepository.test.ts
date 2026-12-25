import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { prisma } from '../../../../../server/utils/db'
import {
  buildHrZonesFromThreshold,
  buildPowerZonesFromFtp
} from '../../../../../shared/sport-zones'
import {
  calculateHrZones,
  calculatePaceZones,
  calculatePowerZones,
  calculateProfileHrZones
} from '../../../../../server/utils/zones'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    sportSettings: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
      findFirst: vi.fn()
    },
    user: {
      findUnique: vi.fn(),
      update: vi.fn()
    }
  }
}))

describe('sportSettingsRepository', () => {
  const userId = 'user-123'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('getByUserId', () => {
    it('should return existing settings and not create default if it exists', async () => {
      const mockSettings = [{ isDefault: true, id: 's-1', ftp: 250 }]
      vi.mocked(prisma.sportSettings.findMany).mockResolvedValue(mockSettings as any)

      const result = await sportSettingsRepository.getByUserId(userId)

      expect(result[0]).toMatchObject({
        isDefault: true,
        id: 's-1',
        ftp: 250,
        loadPreference: 'HR_PACE_POWER'
      })
      expect(prisma.user.findUnique).not.toHaveBeenCalled()
    })

    it('should lazy-create default profile if missing', async () => {
      vi.mocked(prisma.sportSettings.findMany).mockResolvedValue([] as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        ftp: 200,
        lthr: 160,
        maxHr: 180,
        restingHr: 50
      } as any)
      // createDefault upserts on the external id so concurrent callers cannot race a duplicate.
      vi.mocked(prisma.sportSettings.upsert).mockResolvedValue({
        isDefault: true,
        id: 'new-def',
        ftp: 200
      } as any)

      const result = await sportSettingsRepository.getByUserId(userId)

      expect(prisma.sportSettings.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            userId,
            isDefault: true,
            ftp: 200,
            loadPreference: 'HR_PACE_POWER'
          })
        })
      )
      expect(result[0].isDefault).toBe(true)
    })
  })

  describe('deleteSettings', () => {
    it("only deletes the athlete's own non-default profiles", async () => {
      await sportSettingsRepository.deleteSettings(userId, ['s-2', 's-3'])

      expect(prisma.sportSettings.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['s-2', 's-3'] }, userId, isDefault: false }
      })
    })
  })

  describe('upsertSettings', () => {
    it('keeps profiles omitted from a partial list', async () => {
      await sportSettingsRepository.upsertSettings(userId, [])

      expect(prisma.sportSettings.deleteMany).not.toHaveBeenCalled()
    })

    it.each([false, true])(
      'rejects a foreign setting (default=%s) without any writes',
      async (isDefault) => {
        vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue({
          id: 'foreign-setting',
          userId: 'other-athlete',
          isDefault
        } as any)
        await expect(
          sportSettingsRepository.upsertSettings(userId, [
            {
              id: 'foreign-setting',
              ftp: 1,
              source: 'manual',
              externalId: 'fallback'
            }
          ])
        ).rejects.toMatchObject({ statusCode: 404 })
        expect(prisma.sportSettings.update).not.toHaveBeenCalled()
        expect(prisma.sportSettings.upsert).not.toHaveBeenCalled()
        expect(prisma.sportSettings.create).not.toHaveBeenCalled()
        expect(prisma.user.update).not.toHaveBeenCalled()
      }
    )

    it('scopes owned ID updates to the authenticated owner', async () => {
      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue({
        id: 'owned-setting',
        userId,
        isDefault: false
      } as any)
      vi.mocked(prisma.sportSettings.update).mockResolvedValue({
        id: 'owned-setting',
        userId,
        isDefault: false,
        ftp: 280
      } as any)
      const result = await sportSettingsRepository.upsertSettings(userId, [
        { id: 'owned-setting', ftp: 280 }
      ])
      expect(prisma.sportSettings.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'owned-setting', userId }
        })
      )
      expect(result[0]).toMatchObject({ id: 'owned-setting', ftp: 280 })
    })

    it('preserves fallback creation when the supplied ID does not exist', async () => {
      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue(null)
      vi.mocked(prisma.sportSettings.create).mockResolvedValue({
        id: 'missing-setting',
        userId,
        isDefault: false
      } as any)
      await sportSettingsRepository.upsertSettings(userId, [
        { id: 'missing-setting', types: ['Run'] }
      ])
      expect(prisma.sportSettings.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ id: 'missing-setting', userId, types: ['Run'] })
        })
      )
    })

    it('preserves the owner-scoped external ID upsert', async () => {
      vi.mocked(prisma.sportSettings.upsert).mockResolvedValue({
        id: 'imported-setting',
        userId,
        isDefault: false
      } as any)
      await sportSettingsRepository.upsertSettings(userId, [
        { source: 'intervals', externalId: 'ride', ftp: 270 }
      ])
      expect(prisma.sportSettings.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId_source_externalId: { userId, source: 'intervals', externalId: 'ride' } },
          create: expect.objectContaining({ userId, source: 'intervals', externalId: 'ride' })
        })
      )
    })

    it('should sync Default profile updates back to legacy User fields', async () => {
      const settingsPayload = [
        {
          id: 's-default',
          isDefault: true,
          ftp: 300,
          lthr: 170,
          maxHr: 190,
          restingHr: 55
        }
      ]

      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue({
        id: 's-default',
        userId,
        isDefault: true
      } as any)
      vi.mocked(prisma.sportSettings.update).mockResolvedValue({
        id: 's-default',
        isDefault: true,
        ftp: 300,
        lthr: 170,
        maxHr: 190,
        restingHr: 55
      } as any)

      await sportSettingsRepository.upsertSettings(userId, settingsPayload)

      // Verify sport settings update
      expect(prisma.sportSettings.update).toHaveBeenCalled()

      // Verify sync back to user
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: {
          ftp: 300,
          lthr: 170,
          maxHr: 190,
          restingHr: 55
        }
      })
    })

    it('should NOT sync back to User if setting is not Default', async () => {
      const settingsPayload = [
        {
          id: 's-run',
          isDefault: false,
          types: ['Run'],
          ftp: 280
        }
      ]

      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue({
        id: 's-run',
        userId,
        isDefault: false
      } as any)
      vi.mocked(prisma.sportSettings.update).mockResolvedValue({
        id: 's-run',
        isDefault: false,
        ftp: 280
      } as any)

      await sportSettingsRepository.upsertSettings(userId, settingsPayload)

      expect(prisma.sportSettings.update).toHaveBeenCalled()
      expect(prisma.user.update).not.toHaveBeenCalled()
    })

    it('preserves explicit value target style in normalized responses', async () => {
      const settingsPayload = [
        {
          id: 's-ride',
          isDefault: false,
          types: ['Ride'],
          targetPolicy: {
            primaryMetric: 'power',
            defaultTargetStyle: 'value',
            preferRangesForSteady: true
          }
        }
      ]

      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue({
        id: 's-ride',
        userId,
        isDefault: false
      } as any)
      vi.mocked(prisma.sportSettings.update).mockResolvedValue({
        id: 's-ride',
        isDefault: false,
        types: ['Ride'],
        loadPreference: 'POWER_HR_PACE',
        targetPolicy: {
          primaryMetric: 'power',
          defaultTargetStyle: 'value',
          preferRangesForSteady: true
        }
      } as any)

      const result = await sportSettingsRepository.upsertSettings(userId, settingsPayload)

      expect(result[0]?.targetPolicy).toMatchObject({
        primaryMetric: 'power',
        defaultTargetStyle: 'value',
        preferRangesForSteady: true
      })
      expect(result[0]?.loadPreference).toBe('POWER_HR_PACE')
    })
  })

  describe('zones when a threshold changes', () => {
    const save = async (existing: any, setting: any) => {
      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue({
        id: 's-1',
        userId,
        isDefault: false,
        ...existing
      } as any)
      vi.mocked(prisma.sportSettings.update).mockResolvedValue({ id: 's-1' } as any)
      await sportSettingsRepository.upsertSettings(userId, [{ id: 's-1', ...setting }])
      return vi.mocked(prisma.sportSettings.update).mock.calls[0]![0].data as any
    }
    const custom = [{ name: 'Easy', min: 0, max: 180 }]

    it('rebuilds calculated power zones when the client omits or resends them', async () => {
      const existing = { ftp: 250, powerZones: calculatePowerZones(250) }

      expect((await save(existing, { ftp: 270 })).powerZones).toEqual(calculatePowerZones(270))
      vi.clearAllMocks()
      expect(
        (await save(existing, { ftp: 270, powerZones: existing.powerZones })).powerZones
      ).toEqual(calculatePowerZones(270))
    })

    it('rebuilds calculated HR zones', async () => {
      const existing = { lthr: 160, maxHr: 185, hrZones: calculateHrZones(160, 185) }

      expect((await save(existing, { lthr: 165 })).hrZones).toEqual(calculateHrZones(165, 185))
    })

    it('rebuilds zones calculated on the settings page in the same model', async () => {
      const existing = {
        ftp: 250,
        lthr: 160,
        maxHr: 185,
        powerZones: buildPowerZonesFromFtp(250),
        hrZones: buildHrZonesFromThreshold(160, 185)
      }
      const data = await save(existing, { ftp: 270, lthr: 165 })

      expect(data.powerZones).toEqual(buildPowerZonesFromFtp(270))
      expect(data.hrZones).toEqual(buildHrZonesFromThreshold(165, 185))
    })

    it('does not keep calculated zones of a cleared threshold', async () => {
      const existing = {
        ftp: 250,
        lthr: 160,
        maxHr: 185,
        powerZones: calculatePowerZones(250),
        hrZones: calculateHrZones(160, 185)
      }
      const data = await save(existing, { ftp: null, lthr: null })

      expect(data.powerZones).toEqual([])
      expect(data.hrZones).toEqual(calculateProfileHrZones(null, 185))
    })

    it('keeps custom zones', async () => {
      const data = await save({ ftp: 250, powerZones: custom }, { ftp: 270, powerZones: custom })

      expect(data.powerZones).toEqual(custom)
    })

    it('stores zones that the client changed together with the threshold', async () => {
      const data = await save(
        { ftp: 250, powerZones: calculatePowerZones(250) },
        { ftp: 270, powerZones: custom }
      )

      expect(data.powerZones).toEqual(custom)
    })
  })

  describe('upsert by external ID', () => {
    const stored = {
      id: 's-1',
      userId,
      ftp: 200,
      powerZones: calculatePowerZones(200),
      hrZones: []
    }
    const setting = { source: 'intervals', externalId: 'ride', ftp: 250, powerZones: null }

    beforeEach(() => {
      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue(stored as any)
      vi.mocked(prisma.sportSettings.upsert).mockResolvedValue(stored as any)
    })

    it('moves calculated zones with a threshold that arrives without zones', async () => {
      await sportSettingsRepository.upsertSettings(userId, [setting])

      const call: any = vi.mocked(prisma.sportSettings.upsert).mock.calls[0]![0]
      expect(call.update.powerZones).toEqual(calculatePowerZones(250))
    })

    it('keeps new zone names sent with a new threshold', async () => {
      const renamed = stored.powerZones.map((zone, i) => ({ ...zone, name: `Mine ${i}` }))

      await sportSettingsRepository.upsertSettings(userId, [{ ...setting, powerZones: renamed }])

      const call: any = vi.mocked(prisma.sportSettings.upsert).mock.calls[0]![0]
      expect(call.update.powerZones).toEqual(
        calculatePowerZones(250).map((zone, i) => ({ ...zone, name: `Mine ${i}` }))
      )
    })
  })

  describe('pace unit normalization across runner, swimmer, and rower profiles', () => {
    const toMetersPerMinuteZones = (zones: Array<{ name: string; min: number; max: number }>) =>
      zones.map((z, i) => ({
        ...z,
        min: z.min * 60,
        max: i === zones.length - 1 ? 999 : z.max * 60
      }))

    it.each([
      ['runner', ['Run'], 4.0],
      ['swimmer', ['Swim'], 0.85],
      ['fast swimmer', ['Swim'], 1.4],
      ['rower', ['Rowing'], 4.5]
    ])(
      'keeps canonical m/s %s thresholdPace and paceZones unchanged',
      async (_label, types, mps) => {
        const mpsZones = calculatePaceZones(mps)
        vi.mocked(prisma.sportSettings.findMany).mockResolvedValue([
          { isDefault: true, id: 'def' },
          { id: 'sport-1', isDefault: false, types, thresholdPace: mps, paceZones: mpsZones }
        ] as any)

        const result = await sportSettingsRepository.getByUserId(userId)
        const profile = result.find((s: any) => s.id === 'sport-1')

        expect(profile.thresholdPace).toBeCloseTo(mps, 5)
        expect(profile.paceZones).toEqual(mpsZones)
      }
    )

    it.each([
      ['runner', ['Run'], 4.0],
      ['swimmer', ['Swim'], 0.85],
      ['rower', ['Rowing'], 4.5]
    ])(
      'normalizes legacy m/min %s paceZones while preserving already-m/s thresholdPace',
      async (_label, types, mps) => {
        const mpsZones = calculatePaceZones(mps)
        const mpmZones = toMetersPerMinuteZones(mpsZones)
        vi.mocked(prisma.sportSettings.findMany).mockResolvedValue([
          { isDefault: true, id: 'def' },
          {
            id: 'sport-legacy',
            isDefault: false,
            source: 'intervals',
            types,
            thresholdPace: mps,
            paceZones: mpmZones
          }
        ] as any)

        const result = await sportSettingsRepository.getByUserId(userId)
        const profile = result.find((s: any) => s.id === 'sport-legacy')

        expect(profile.thresholdPace).toBeCloseTo(mps, 5)
        expect(profile.paceZones[0].max).toBeCloseTo(mpsZones[0]!.max, 4)
        expect(profile.paceZones[4].max).toBeCloseTo(mpsZones[4]!.max, 4)
      }
    )

    it.each([
      ['runner', ['Run'], 4.0],
      ['swimmer', ['Swim'], 0.85],
      ['rower', ['Rowing'], 4.5]
    ])(
      'normalizes %s profiles when both thresholdPace and paceZones are stored in m/min',
      async (_label, types, mps) => {
        const mpsZones = calculatePaceZones(mps)
        const mpmZones = toMetersPerMinuteZones(mpsZones)
        vi.mocked(prisma.sportSettings.findMany).mockResolvedValue([
          { isDefault: true, id: 'def' },
          {
            id: 'sport-mpm',
            isDefault: false,
            types,
            thresholdPace: mps * 60,
            paceZones: mpmZones
          }
        ] as any)

        const result = await sportSettingsRepository.getByUserId(userId)
        const profile = result.find((s: any) => s.id === 'sport-mpm')

        expect(profile.thresholdPace).toBeCloseTo(mps, 4)
        expect(profile.paceZones[0].max).toBeCloseTo(mpsZones[0]!.max, 4)
        expect(profile.paceZones[4].max).toBeCloseTo(mpsZones[4]!.max, 4)
      }
    )

    it('does not divide an Intervals m/s profile with a 9999/60 top-zone sentinel by 60', async () => {
      const mps = 4.0
      const zones = calculatePaceZones(mps).map((z, i, arr) =>
        i === arr.length - 1 ? { ...z, max: 9999 / 60 } : z
      )
      vi.mocked(prisma.sportSettings.findMany).mockResolvedValue([
        { isDefault: true, id: 'def' },
        {
          id: 'sport-sentinel',
          isDefault: false,
          types: ['Run'],
          thresholdPace: mps,
          paceZones: zones
        }
      ] as any)

      const result = await sportSettingsRepository.getByUserId(userId)
      const profile = result.find((s: any) => s.id === 'sport-sentinel')

      expect(profile.thresholdPace).toBeCloseTo(mps, 5)
      expect(profile.paceZones[0].max).toBeCloseTo(zones[0]!.max, 5)
    })
  })
})
