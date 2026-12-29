import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { prisma } from '../../../../../server/utils/db'
import {
  buildHrZonesFromThreshold,
  buildPaceZonesFromThreshold,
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
    },
    $transaction: vi.fn((steps: Promise<unknown>[]) => Promise.all(steps))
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
      // The sync of sent Garmin workouts notices the deletion by this date.
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: { updatedAt: expect.any(Date) }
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

    it('does not create a deleted profile again from an edit (CW-1349)', async () => {
      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue(null)

      await expect(
        sportSettingsRepository.upsertSettings(userId, [
          { id: 'deleted', types: ['Run'], source: 'manual', externalId: 'manual_1' }
        ])
      ).rejects.toMatchObject({ statusCode: 404 })
      expect(prisma.sportSettings.create).not.toHaveBeenCalled()
      expect(prisma.sportSettings.upsert).not.toHaveBeenCalled()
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

    it.each([calculatePowerZones, buildPowerZonesFromFtp])(
      'moves calculated zones that the athlete renamed (CW-1349)',
      async (calculate) => {
        const rename = (zones: any[]) =>
          zones.map((zone, i) => (i === 1 ? { ...zone, name: 'Easy' } : zone))
        const powerZones = rename(calculate(200))
        const { powerZones: moved } = await save({ ftp: 200, powerZones }, { ftp: 250, powerZones })

        expect(moved).toEqual(rename(calculate(250)))
      }
    )

    it('moves renamed HR zones, but not to a model with other zones (CW-1349)', async () => {
      const rename = (zones: any[]) =>
        zones.map((zone, i) => (i === 3 ? { ...zone, name: 'Hard' } : zone))
      const lthrZones = { lthr: 160, maxHr: 185, hrZones: rename(calculateHrZones(160, 185)) }
      expect((await save(lthrZones, { lthr: 165 })).hrZones).toEqual(
        rename(calculateHrZones(165, 185))
      )
      vi.clearAllMocks()
      const maxHrZones = { maxHr: 185, hrZones: rename(calculateHrZones(null, 185)) }
      expect((await save(maxHrZones, { lthr: 165 })).hrZones).toBeUndefined()
    })

    it('keeps one bound that the athlete typed in renamed zones (CW-1349)', async () => {
      const powerZones = calculatePowerZones(200).map((zone, i) =>
        i === 1 ? { ...zone, name: 'Easy', max: zone.max + 1 } : zone
      )
      const data = await save({ ftp: 200, powerZones }, { ftp: 250, powerZones })

      expect(data.powerZones).toEqual(powerZones)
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

  describe('pace zones (CW-1346)', () => {
    const save = async (existing: any, setting: any, by: 'id' | 'externalId' = 'id') => {
      const stored = { id: 's-1', userId, ...existing }
      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue(stored)
      vi.mocked(prisma.sportSettings.update).mockResolvedValue(stored)
      vi.mocked(prisma.sportSettings.upsert).mockResolvedValue(stored)
      const key = by === 'id' ? { id: 's-1' } : { source: 'intervals', externalId: 'run' }
      await sportSettingsRepository.upsertSettings(userId, [{ ...key, ...setting }])
      return by === 'id'
        ? (vi.mocked(prisma.sportSettings.update).mock.calls[0]![0].data as any)
        : (vi.mocked(prisma.sportSettings.upsert).mock.calls[0]![0].update as any)
    }

    describe.each(['id', 'externalId'] as const)('of a profile stored by %s', (by) => {
      it.each([calculatePaceZones, buildPaceZonesFromThreshold])(
        'follow the pace in the model of %o, whether they are sent or not',
        async (build) => {
          const existing = { thresholdPace: 4, paceZones: build(4) }
          expect((await save(existing, { thresholdPace: 5 }, by)).paceZones).toEqual(build(5))
          vi.clearAllMocks()
          const resent = { thresholdPace: 5, paceZones: existing.paceZones }
          expect((await save(existing, resent, by)).paceZones).toEqual(build(5))
        }
      )
    })

    it('stay when the athlete edited them, now or before', async () => {
      const calculated = calculatePaceZones(4)
      const edited = calculated.map((zone, i) => (i === 1 ? { ...zone, max: 3.7 } : zone))
      const custom = { thresholdPace: 4, paceZones: edited }

      expect((await save(custom, { thresholdPace: 5 })).paceZones).toBeUndefined()
      vi.clearAllMocks()
      expect((await save(custom, { ...custom, thresholdPace: 5 })).paceZones).toEqual(edited)
      vi.clearAllMocks()
      const now = { thresholdPace: 5, paceZones: edited }
      expect((await save({ ...custom, paceZones: calculated }, now)).paceZones).toEqual(edited)
    })

    it('are left alone when the pace is not sent or the same', async () => {
      const existing = { thresholdPace: 4, paceZones: calculatePaceZones(4) }
      expect((await save(existing, { name: 'Running' })).paceZones).toBeUndefined()
      vi.clearAllMocks()
      expect((await save(existing, { thresholdPace: 4 })).paceZones).toBeUndefined()
    })

    it('go with a cleared pace, as power zones do with a cleared FTP', async () => {
      const existing = { thresholdPace: 4, paceZones: calculatePaceZones(4) }
      expect((await save(existing, { thresholdPace: null })).paceZones).toEqual([])
    })

    // 48 m/min; the end of the last zone is 999
    const perMinute = {
      thresholdPace: 48,
      paceZones: [
        { name: 'Z1', min: 0, max: 48 },
        { name: 'Z2', min: 48, max: 999 }
      ]
    }
    it.each(['id', 'externalId'] as const)(
      'and the pace of an old row in metres/minute are converted together (%s)',
      async (by) => {
        const edited = [{ name: 'Mine', min: 0, max: 0.7 }]
        expect(await save(perMinute, { paceZones: edited }, by)).toMatchObject({
          thresholdPace: 0.8,
          paceZones: edited
        })
        vi.clearAllMocks()
        const cleared = await save(perMinute, { thresholdPace: null }, by)
        expect(cleared.thresholdPace).toBeNull()
        expect(cleared.paceZones[0].max).toBeCloseTo(0.8)
        vi.clearAllMocks()
        expect((await save(perMinute, { name: 'Swim' }, by)).thresholdPace).toBeUndefined()
      }
    )

    const read = async (setting: any) => {
      const row = { isDefault: true, id: 's-1', ...setting }
      vi.mocked(prisma.sportSettings.findMany).mockResolvedValue([row])
      return (await sportSettingsRepository.getByUserId(userId))[0]
    }

    it.each([
      ['calculated here', calculatePaceZones(0.8)],
      // 999 from Intervals.icu, converted to m/s
      ['synced', [{ name: 'Z1', min: 0, max: 0.7 }, { name: 'Z2', min: 0.7, max: 16.65 }]] // prettier-ignore
    ])('of a slow swimmer that were %s stay in m/s', async (_name, paceZones) => {
      expect(await read({ thresholdPace: 0.8, paceZones })).toMatchObject({
        thresholdPace: 0.8,
        paceZones
      })
    })

    it.each([
      ['a run', 4, 4],
      ['a swim', 0.8, 0.8],
      ['a swim with the pace in metres/minute too', 48, 0.8]
    ])('of an old row in metres/minute are converted for %s', async (_name, stored, mps) => {
      const paceZones = [
        { name: 'Z1', min: 0, max: mps * 60 },
        { name: 'Z2', min: mps * 60, max: 999 }
      ]
      const setting = await read({ thresholdPace: stored, paceZones })

      expect(setting.thresholdPace).toBeCloseTo(mps)
      expect(setting.paceZones[0].max).toBeCloseTo(mps)
      expect(setting.paceZones[1].max).toBeCloseTo(16.65)
    })
  })

  describe('zones imported from Intervals.icu (CW-1346)', () => {
    const imported = (bounds: number[]) =>
      bounds.map((max, i) => ({ name: `Zone ${i + 1}`, min: i === 0 ? 0 : bounds[i - 1]!, max }))
    const save = async (existing: any, setting: any) => {
      const stored = { id: 's-1', userId, ...existing }
      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue(stored)
      vi.mocked(prisma.sportSettings.update).mockResolvedValue(stored)
      await sportSettingsRepository.upsertSettings(userId, [{ id: 's-1', ...setting }])
      return vi.mocked(prisma.sportSettings.update).mock.lastCall![0].data as any
    }
    const power = imported([126, 172, 206, 240, 275, 344, 2288])
    const hr = imported([136, 152, 158, 169, 174, 179, 188])

    it('follow the threshold when they have the proposed percentages', async () => {
      expect((await save({ ftp: 229, powerZones: power }, { ftp: 250 })).powerZones).toEqual(
        imported([138, 188, 225, 263, 300, 375, 2498])
      )
      const moved = await save({ lthr: 170, maxHr: 188, hrZones: hr }, { lthr: 160 })
      expect(moved.hrZones).toEqual(imported([128, 142, 149, 158, 163, 168, 188]))
    })

    it('go with a cleared threshold, unless the athlete typed a bound (CW-1349)', async () => {
      const cleared = await save(
        { ftp: 229, powerZones: power, lthr: 170, maxHr: 188, hrZones: hr },
        { ftp: null, lthr: null }
      )
      expect(cleared).toMatchObject({ powerZones: [], hrZones: [] })

      const typed = power.map((zone, i) => (i === 1 ? { ...zone, max: 180 } : zone))
      expect(
        (await save({ ftp: 229, powerZones: typed }, { ftp: null })).powerZones
      ).toBeUndefined()
    })

    it('stay when the athlete typed a bound', async () => {
      // 131 W is 57 % of FTP, so it could pass for a percentage
      const typed = imported([131, 172, 206, 240, 275, 344, 2288])
      expect((await save({ ftp: 229, powerZones: typed }, { ftp: 250 })).powerZones).toBeUndefined()
      const single = power.map((zone, i) => (i === 1 ? { ...zone, max: 180 } : zone))
      expect(
        (await save({ ftp: 229, powerZones: single }, { ftp: 250, powerZones: single })).powerZones
      ).toEqual(single)
    })
  })

  describe('zones of a threshold that is cleared and entered again', () => {
    // A row that keeps what is written to it, and a client that sends the whole profile back
    const profile = (row: any) => {
      const stored = { id: 's-1', userId, ...row }
      vi.mocked(prisma.sportSettings.findUnique).mockImplementation((async () => stored) as any)
      vi.mocked(prisma.sportSettings.update).mockImplementation((async ({ data }: any) => {
        for (const [key, value] of Object.entries(data)) {
          if (value !== undefined) stored[key] = value
        }
        return stored
      }) as any)
      return {
        stored,
        send: (change: any) =>
          sportSettingsRepository.upsertSettings(userId, [
            { ...structuredClone(stored), ...change }
          ])
      }
    }
    const power = buildPowerZonesFromFtp(250)
    power[1]!.name = 'All day'

    it('come back in the same model and with the same names', async () => {
      const { stored, send } = profile({
        ftp: 250,
        powerZones: power,
        zoneConfiguration: { paceDisplayUnit: 'PER_MILE' }
      })
      await send({ ftp: null })
      expect(stored.powerZones).toEqual([])

      await send({ ftp: 250 })
      expect(stored.powerZones).toEqual(power)
      expect(stored.zoneConfiguration.paceDisplayUnit).toBe('PER_MILE')

      await send({ ftp: null })
      await send({ ftp: 200 })
      expect(stored.powerZones.at(-1)).toEqual({ name: 'SS Sweet Spot', min: 168, max: 194 })
      expect(stored.powerZones[1].name).toBe('All day')
    })

    it('also with an older zoneConfiguration from the client', async () => {
      const { stored, send } = profile({ ftp: 250, powerZones: power, zoneConfiguration: {} })
      await send({ ftp: null })
      await send({ ftp: 250, zoneConfiguration: { paceDisplayUnit: 'PER_KM' } })
      expect(stored.powerZones).toEqual(power)
    })

    it('for heart rate and pace', async () => {
      const hrZones = buildHrZonesFromThreshold(170, 188)
      const paceZones = buildPaceZonesFromThreshold(4)
      const { stored, send } = profile({
        lthr: 170,
        maxHr: 188,
        hrZones,
        thresholdPace: 4,
        paceZones
      })
      await send({ lthr: null, maxHr: null, thresholdPace: null })
      expect(stored).toMatchObject({ hrZones: [], paceZones: [] })

      await send({ lthr: 170, maxHr: 188, thresholdPace: 4 })
      expect(stored).toMatchObject({ hrZones, paceZones })
    })
  })

  describe('a second Default profile (CW-1346)', () => {
    it('is not read: the filled one is used, in whatever order they come', async () => {
      const empty = { id: 'a', isDefault: true, createdAt: new Date('2026-01-01') }
      const filled = { id: 'b', isDefault: true, ftp: 229, createdAt: new Date('2026-06-01') }
      const run = { id: 'c', isDefault: false }
      for (const rows of [
        [empty, filled, run],
        [filled, empty, run]
      ]) {
        vi.mocked(prisma.sportSettings.findMany).mockResolvedValue(rows as any)
        const ids = (await sportSettingsRepository.getByUserId(userId)).map((s: any) => s.id)
        expect(ids).toEqual(['b', 'c'])
      }
    })

    it('is not created from what a client or a sync sends', async () => {
      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue(null)
      vi.mocked(prisma.sportSettings.create).mockResolvedValue({} as any)
      vi.mocked(prisma.sportSettings.upsert).mockResolvedValue({} as any)
      const sent = { types: [], isDefault: true }
      await sportSettingsRepository.upsertSettings(userId, [
        sent,
        { ...sent, source: 'system', externalId: 'default_other' }
      ])
      expect(vi.mocked(prisma.sportSettings.create).mock.lastCall![0].data.isDefault).toBe(false)
      expect(vi.mocked(prisma.sportSettings.upsert).mock.lastCall![0].create.isDefault).toBe(false)
    })
  })

  describe('target settings of a stored profile', () => {
    const stored = {
      id: 's-1',
      userId,
      loadPreference: 'POWER_HR_PACE',
      targetPolicy: {
        primaryMetric: 'power',
        fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
        strictPrimary: false,
        defaultTargetStyle: 'value'
      }
    }
    const synced = async (setting: any) => {
      vi.mocked(prisma.sportSettings.findUnique).mockResolvedValue(stored as any)
      vi.mocked(prisma.sportSettings.upsert).mockResolvedValue(stored as any)
      await sportSettingsRepository.upsertSettings(userId, [
        { source: 'intervals', externalId: 'ride', ...setting }
      ])
      return vi.mocked(prisma.sportSettings.upsert).mock.calls[0]![0].update
    }

    it.each([{ ftp: 250 }, { ftp: 250, loadPreference: 'POWER_HR_PACE' }])(
      'stay as they are after a sync of %o',
      async (setting) => {
        const update = await synced(setting)

        for (const key of ['targetPolicy', 'targetFormatPolicy', 'loadPreference']) {
          expect(update).not.toHaveProperty(key)
        }
      }
    )

    it('take a new load preference and keep the rest of the policy', async () => {
      const update = await synced({ loadPreference: 'HR_POWER_PACE' })

      expect(update).toMatchObject({
        loadPreference: 'HR_POWER_PACE',
        targetPolicy: {
          primaryMetric: 'heartRate',
          strictPrimary: false,
          defaultTargetStyle: 'value'
        }
      })
      expect(update).not.toHaveProperty('targetFormatPolicy')
    })
  })

  describe('a new profile without zones', () => {
    const thresholds = { types: ['Ride'], ftp: 250, lthr: 170 }
    const created = async (setting: any) => {
      vi.mocked(prisma.sportSettings.create).mockResolvedValue({ id: 's-9' } as any)
      await sportSettingsRepository.upsertSettings(userId, [{ ...thresholds, ...setting }])
      return (vi.mocked(prisma.sportSettings.create).mock.calls.at(-1)![0] as any).data
    }

    it('gets them from its thresholds', async () => {
      const data = await created({})

      expect(data.powerZones).toEqual(calculatePowerZones(250))
      expect(data.hrZones.length).toBeGreaterThan(0)
    })

    it('keeps the zones that were sent, also empty ones', async () => {
      const data = await created({ powerZones: [], hrZones: [] })

      expect(data).toMatchObject({ powerZones: [], hrZones: [] })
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
})

it('keeps strict trail targets and local zones while reading the family pace', async () => {
  const targetPolicy = { primaryMetric: 'heartRate', strictPrimary: true }
  const hrZones = [{ name: 'Z2', min: 125, max: 140 }]
  vi.mocked(prisma.sportSettings.findMany).mockResolvedValueOnce([
    { id: 'trail', types: ['TrailRun'], maxHr: 195, hrZones, targetPolicy },
    { id: 'road', types: ['Run'], thresholdPace: 3.5, maxHr: 180, lthr: 160 }
  ] as any)
  const selected = await sportSettingsRepository.getForActivityType(
    'athlete',
    'TrailRun',
    undefined,
    { createDefault: false }
  )
  expect(selected).toMatchObject({
    id: 'trail',
    maxHr: 195,
    hrZones,
    targetPolicy,
    thresholdPace: 3.5,
    lthr: 160
  })
})
