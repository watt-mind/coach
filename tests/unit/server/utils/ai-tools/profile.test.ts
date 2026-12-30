import { asSchema } from 'ai'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { profileTools } from '../../../../../server/utils/ai-tools/profile'
import { calculatePaceZones } from '../../../../../server/utils/zones'
import { buildPaceZonesFromThreshold } from '../../../../../shared/sport-zones'
import { userRepository } from '../../../../../server/utils/repositories/userRepository'
import { bodyMeasurementRepository } from '../../../../../server/utils/repositories/bodyMeasurementRepository'

// No body measurements: the profile weight is the current one
vi.mock('../../../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

// Mock the repository
vi.mock('../../../../../server/utils/repositories/userRepository', () => ({
  userRepository: {
    getById: vi.fn(),
    update: vi.fn()
  }
}))

const { findUser, updateMetrics, applySportThresholdChanges, recordProfileMetrics, sportSettings } =
  vi.hoisted(() => ({
    findUser: vi.fn(),
    updateMetrics: vi.fn(),
    applySportThresholdChanges: vi.fn(),
    recordProfileMetrics: vi.fn(),
    sportSettings: { getByUserId: vi.fn(), getDefault: vi.fn(), upsertSettings: vi.fn() }
  }))
const { findMeasurement } = vi.hoisted(() => ({ findMeasurement: vi.fn() }))
const { report, dispatchTask } = vi.hoisted(() => ({
  report: { create: vi.fn(async () => ({ id: 'report-1' })), update: vi.fn() },
  dispatchTask: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: findUser },
    $transaction: (run: any) => run({ $queryRaw: vi.fn() }),
    report,
    bodyMeasurementEntry: { findFirst: findMeasurement }
  }
}))
vi.mock('../../../../../server/utils/task-dispatcher', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  dispatchTask
}))
vi.mock('../../../../../server/utils/athleteMetricsService', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  athleteMetricsService: { updateMetrics, applySportThresholdChanges }
}))
vi.mock('../../../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordProfileMetrics }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: sportSettings
}))

describe('profileTools', () => {
  const userId = 'user-123'
  const timezone = 'UTC'
  const aiSettings = { aiRequireToolApproval: false } as any
  const tools = profileTools(userId, timezone, aiSettings)

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('fails the profile report when its job cannot be started (CW-1337)', async () => {
    dispatchTask.mockRejectedValueOnce(new Error('queue down'))
    const tool = Object.values(tools).find((t: any) =>
      String(t.execute).includes('generate-athlete-profile')
    ) as any

    const result = await tool.execute({}, { toolCallId: '1', messages: [], context: {} })

    expect(result.error).toContain('queue down')
    expect(report.update).toHaveBeenCalledWith({
      where: { id: 'report-1' },
      data: { status: 'FAILED' }
    })
  })

  const call = { toolCallId: '1', messages: [], context: {} }

  it('records a weigh-in that equals the stored weight, once a day (CW-1496)', async () => {
    vi.mocked(userRepository.getById).mockResolvedValue({ weightUnits: 'Pounds' } as any)
    findUser.mockResolvedValue({ weight: 69.85, timezone: 'UTC' })
    const weighIn = { weight: 154, weight_unit: 'lb' }

    await (tools.update_user_profile as any).execute(weighIn, call)
    expect(recordProfileMetrics).toHaveBeenCalledWith(userId, { weight: expect.any(Number) })
    expect(updateMetrics).toHaveBeenCalledWith(
      userId,
      expect.objectContaining({ weight: expect.any(Number) }),
      { weightUpdateSource: 'manual' }
    )

    recordProfileMetrics.mockClear()
    findMeasurement.mockResolvedValueOnce({ value: 69.85 })
    await (tools.update_user_profile as any).execute(weighIn, call)
    expect(recordProfileMetrics).not.toHaveBeenCalled()

    // Another weight was recorded after the first weigh-in
    findMeasurement.mockResolvedValueOnce({ value: 71 })
    await (tools.update_user_profile as any).execute(weighIn, call)
    expect(recordProfileMetrics).toHaveBeenCalledOnce()
  })

  it('takes the weight in a profile that an MCP client sends back for no weigh-in', async () => {
    vi.mocked(userRepository.getById).mockResolvedValue({} as any)
    findUser.mockResolvedValue({ weight: 70, timezone: 'UTC' })
    const mcpTools = profileTools(userId, timezone, {} as any, { scopes: new Set() } as any)
    const save = (input: any) => (mcpTools.update_user_profile as any).execute(input)
    recordProfileMetrics.mockClear()

    await save({ weight: 70, weight_unit: 'kg', city: 'Boulder' })
    expect(recordProfileMetrics).not.toHaveBeenCalled()

    await save({ weight: 70, weight_unit: 'kg' })
    expect(recordProfileMetrics).toHaveBeenCalledOnce()
  })

  it.each(['update_user_profile', 'update_sport_settings'] as const)(
    '%s saves a value of today that was approved after midnight',
    async (name) => {
      vi.useFakeTimers({ now: new Date('2026-12-02T00:05:00Z') })
      try {
        const save = (effective_date: string, context = {}) =>
          (profileTools(userId, 'UTC', {} as any)[name] as any).execute(
            { ftp: 265, effective_date },
            { ...call, context }
          )
        sportSettings.getByUserId.mockResolvedValue([])
        sportSettings.upsertSettings.mockResolvedValue([{ id: 's', name: 'Ride' }])

        expect(await save('2026-12-01', { isApproved: true })).toMatchObject({ success: true })
        expect(await save('2026-12-01')).toMatchObject({ success: false })
        expect(await save('2026-12-02T00:00:00')).toMatchObject({ success: true })
        expect(await save('today')).toMatchObject({ success: true })
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it.each(['update_user_profile', 'update_sport_settings'] as const)(
    '%s saves nothing for a value from another day (CW-1496)',
    async (name) => {
      const asking = profileTools(userId, timezone, { aiRequireToolApproval: true } as any)
      const input = { ftp: 265, effective_date: '2020-01-06' }

      expect(await (asking[name] as any).needsApproval(input, call)).toBe(false)
      const result = await (asking[name] as any).execute(input, call)

      expect(result).toMatchObject({ success: false })
      expect(result.error).toContain('Nothing was saved')
      expect(updateMetrics).not.toHaveBeenCalled()
      expect(sportSettings.upsertSettings).not.toHaveBeenCalled()
    }
  )

  it('takes only a weight on its own for an earlier day (CW-1588)', async () => {
    const asking = profileTools(userId, timezone, { aiRequireToolApproval: true } as any)
    const asks = (input: any) => (asking.update_user_profile as any).needsApproval(input, call)
    const weighIn = { weight: 70, weight_unit: 'kg', effective_date: '2020-01-06' }

    expect(await asks(weighIn)).toBe(true)
    expect(await asks({ ...weighIn, ftp: 250 })).toBe(false)
    expect(await asks({ ...weighIn, effective_date: '2020-02-30' })).toBe(false)
    expect(await asks({ ...weighIn, effective_date: '2999-01-01' })).toBe(false)
    expect(
      await (asking.update_user_profile as any).execute({ ...weighIn, ftp: 250 }, call)
    ).toMatchObject({ success: false })
  })

  it('records thirty inclusive local days in the report', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T04:30:00Z'), toFake: ['Date'] })
    try {
      await profileTools(userId, 'America/Denver', aiSettings).generate_athlete_profile.execute!(
        {},
        {} as any
      )
      expect(report.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          dateRangeStart: new Date('2026-12-02T07:00Z'),
          dateRangeEnd: new Date('2027-01-01T06:59:59.999Z')
        })
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('promises no new FTP or zones for a profile report (CW-1411)', async () => {
    const tool = tools.generate_athlete_profile as any
    const result = await tool.execute({}, { toolCallId: '1', messages: [], context: {} })

    expect(tool.description).toContain('does not change the FTP')
    expect(result.message).toContain('not the FTP or the zones')
  })

  describe('get_user_profile', () => {
    it('gives the newer measured weight, as the dashboard does', async () => {
      vi.spyOn(bodyMeasurementRepository, 'getLatestForMetric').mockResolvedValueOnce({
        value: 75,
        recordedAt: new Date('2026-12-20'),
        source: 'oauth:withings'
      } as any)
      findUser.mockResolvedValue({ id: userId, weight: 80, weightSourceMode: 'AUTO' })

      const result: any = await tools.get_user_profile.execute!(
        {},
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result.weight).toBe(75)
    })

    it('should return user profile data when user exists', async () => {
      const mockUser = {
        id: userId,
        name: 'Test Athlete',
        ftp: 250,
        maxHr: 190,
        weight: 75,
        aiPersona: 'Coach'
      }

      findUser.mockResolvedValue(mockUser)

      const result = await tools.get_user_profile.execute(
        {},
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(findUser).toHaveBeenCalledWith(expect.objectContaining({ where: { id: userId } }))
      expect(result).toEqual({
        name: 'Test Athlete',
        ftp: 250,
        maxHr: 190,
        weight: 75,
        weight_unit: 'kg',
        weight_display: '75.0 kg',
        height_unit: 'cm',
        aiPersona: 'Coach',
        // Undefined fields should be undefined in result if not in mock
        dob: undefined,
        restingHr: undefined,
        sex: undefined,
        city: undefined,
        state: undefined,
        country: undefined,
        timezone: undefined,
        language: undefined,
        weightUnits: undefined,
        height: undefined,
        heightUnits: undefined,
        distanceUnits: undefined,
        temperatureUnits: undefined
      })
    })

    it('names the unit of the stored values next to the preferred one (CW-1342)', async () => {
      findUser.mockResolvedValue({
        id: userId,
        weight: 70,
        weightUnits: 'Pounds',
        height: 180,
        heightUnits: 'ft/in'
      })

      expect(
        await tools.get_user_profile.execute({}, { toolCallId: '1', messages: [], context: {} })
      ).toMatchObject({
        weight: 70,
        weight_unit: 'kg',
        weight_display: '154.3 lbs',
        height: 180,
        height_unit: 'cm',
        height_display: '5\'11"'
      })
    })

    it('should return error when user does not exist', async () => {
      findUser.mockResolvedValue(null)

      const result = await tools.get_user_profile.execute(
        {},
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(findUser).toHaveBeenCalledWith(expect.objectContaining({ where: { id: userId } }))
      expect(result).toEqual({ error: 'Profile not found' })
    })
  })

  describe('update_user_profile', () => {
    it('keeps a successful update if checking the zones afterwards fails', async () => {
      sportSettings.getDefault
        .mockResolvedValueOnce({ ftp: 220 })
        .mockResolvedValueOnce({ ftp: 220 })
        .mockRejectedValueOnce(new Error('offline'))
      const result = await tools.update_user_profile.execute!({ ftp: 250 }, {
        toolCallId: '1',
        messages: []
      } as any)
      expect(result).toMatchObject({ success: true, warning: expect.any(String) })
    })
    it('should map gender to sex in update payload', async () => {
      vi.mocked(userRepository.update).mockResolvedValue({ id: userId, sex: 'Male' } as any)

      const result = await tools.update_user_profile.execute(
        { gender: 'Male' },
        { toolCallId: '2', messages: [], context: {} }
      )

      expect(userRepository.update).toHaveBeenCalledWith(userId, { sex: 'Male' })
      expect(result).toEqual({
        success: true,
        message: 'Profile updated successfully.',
        updated_fields: ['sex']
      })
    })

    it('should prefer explicit sex over gender when both are provided', async () => {
      vi.mocked(userRepository.update).mockResolvedValue({ id: userId, sex: 'Female' } as any)

      await tools.update_user_profile.execute(
        { sex: 'Female', gender: 'Male' },
        { toolCallId: '3', messages: [], context: {} }
      )

      expect(userRepository.update).toHaveBeenCalledWith(userId, { sex: 'Female' })
    })

    it('should convert height to cm when the athlete prefers ft/in', async () => {
      vi.mocked(userRepository.getById).mockResolvedValue({
        id: userId,
        heightUnits: 'ft/in'
      } as any)
      vi.mocked(userRepository.update).mockResolvedValue({ id: userId, height: 182.88 } as any)

      // 5 ft 10 in is 177.8 cm, and the column holds whole centimetres
      await tools.update_user_profile.execute(
        { height: 70 },
        { toolCallId: '4', messages: [], context: {} }
      )

      expect(userRepository.update).toHaveBeenCalledWith(userId, { height: 178 })
    })

    it('should leave height unconverted when the athlete prefers cm (regression guard)', async () => {
      vi.mocked(userRepository.getById).mockResolvedValue({
        id: userId,
        heightUnits: 'cm'
      } as any)
      vi.mocked(userRepository.update).mockResolvedValue({ id: userId, height: 180 } as any)

      await tools.update_user_profile.execute(
        { height: 180 },
        { toolCallId: '5', messages: [], context: {} }
      )

      expect(userRepository.update).toHaveBeenCalledWith(userId, { height: 180 })
    })

    it('saves thresholds and weight the way Settings does (CW-1342)', async () => {
      vi.mocked(userRepository.getById).mockResolvedValue({
        id: userId,
        weightUnits: 'Pounds'
      } as any)
      findUser.mockResolvedValue({ weight: 80, height: 180 })

      const result = await tools.update_user_profile.execute(
        { ftp: 250, weight: 154, city: 'Boulder' },
        { toolCallId: '6', messages: [], context: {} }
      )

      const weight = 154 * 0.45359237
      expect(updateMetrics).toHaveBeenCalledWith(
        userId,
        { ftp: 250, weight, maxHr: undefined, lthr: undefined },
        { weightUpdateSource: 'manual' }
      )
      expect(recordProfileMetrics).toHaveBeenCalledWith(userId, { weight })
      expect(userRepository.update).toHaveBeenCalledWith(userId, { city: 'Boulder' })
      expect(result).toMatchObject({ updated_fields: ['ftp', 'weight', 'city'] })
    })

    it('keeps the unit of an approved value when the preference changed (CW-1437)', async () => {
      vi.mocked(userRepository.getById).mockResolvedValue({
        id: userId,
        weightUnits: 'Kilograms',
        heightUnits: 'cm'
      } as any)
      findUser.mockResolvedValue({ weight: 80, height: 180 })

      const result = await tools.update_user_profile.execute!(
        { weight: 160, weight_unit: 'lb', height: 70, height_unit: 'in' },
        { toolCallId: '6c', messages: [], context: {} }
      )

      expect(recordProfileMetrics).toHaveBeenCalledWith(userId, { weight: 160 * 0.45359237 })
      expect(userRepository.update).toHaveBeenCalledWith(userId, { height: 178 })
      expect(result).toMatchObject({ updated_fields: ['weight', 'height'] })

      vi.mocked(userRepository.getById).mockResolvedValue({ weightUnits: 'Pounds' } as any)
      await tools.update_user_profile.execute!(
        { weight: 72, weight_unit: 'kg' },
        { toolCallId: '6d', messages: [], context: {} }
      )
      expect(recordProfileMetrics).toHaveBeenLastCalledWith(userId, { weight: 72 })
    })

    it('needs the unit from the chat model, not from MCP clients (CW-1437)', async () => {
      const validate = async (built: any, value: any) =>
        (await asSchema(built.update_user_profile.inputSchema).validate!(value)).success
      const mcpTools = profileTools(userId, timezone, aiSettings, {} as any)

      expect(await validate(tools, { weight: 160 })).toBe(false)
      expect(await validate(tools, { height: 70 })).toBe(false)
      expect(await validate(tools, { weight: 160, weight_unit: 'lb' })).toBe(true)
      expect(await validate(tools, { ftp: 250 })).toBe(true)
      expect(await validate(mcpTools, { weight: 160 })).toBe(true)
      expect(await asSchema(tools.update_user_profile.inputSchema).jsonSchema).toMatchObject({
        type: 'object',
        properties: { weight_unit: { enum: ['kg', 'lb'] } }
      })
    })

    it('rounds fractional integer physiology metrics before saving', async () => {
      findUser.mockResolvedValue({ weight: 75, height: 180 })

      await tools.update_user_profile.execute(
        { ftp: 254.6, maxHr: 188.4, restingHr: 51.7, lthr: 169.5 },
        { toolCallId: '6b', messages: [], context: {} }
      )

      expect(updateMetrics).toHaveBeenCalledWith(
        userId,
        { ftp: 255, weight: undefined, maxHr: 188, lthr: 170, restingHr: 52 },
        { weightUpdateSource: 'manual' }
      )
    })
  })

  describe('update_sport_settings', () => {
    const run = (args: any) =>
      tools.update_sport_settings.execute(args, { toolCallId: '7', messages: [], context: {} })

    beforeEach(() => {
      sportSettings.upsertSettings.mockImplementation(async (_userId, [setting]) => [setting])
    })

    it('follows up on a changed threshold (CW-1342)', async () => {
      const stored = [{ id: 'default', isDefault: true, ftp: 200 }]
      sportSettings.getByUserId.mockResolvedValue(stored)

      await expect(run({ id: 'default', ftp: 250 })).resolves.toMatchObject({ success: true })

      expect(applySportThresholdChanges).toHaveBeenCalledWith(userId, stored, [
        expect.objectContaining({ id: 'default', ftp: 250 })
      ])
      // The repository moves the zones of a stored profile itself.
      expect(sportSettings.upsertSettings.mock.calls[0]![1][0]).not.toHaveProperty('powerZones')
    })

    it('gives a new profile zones for its thresholds', async () => {
      sportSettings.getByUserId.mockResolvedValue([])

      await run({ name: 'Running', types: ['Run'], lthr: 170, thresholdPace: 4 })

      const [saved] = sportSettings.upsertSettings.mock.calls[0]![1]
      expect(saved.hrZones.length).toBeGreaterThan(0)
      expect(saved.paceZones[0].max).toBeCloseTo(3.2)
      expect(saved.powerZones).toBeUndefined()
    })

    it('says plainly which zones did not follow (CW-1346)', async () => {
      const powerZones = [{ name: 'Mine', min: 0, max: 150 }]
      sportSettings.getByUserId.mockResolvedValue([{ id: 'ride', ftp: 229, powerZones }])
      sportSettings.upsertSettings.mockResolvedValueOnce([{ id: 'ride', ftp: 250, powerZones }])
      expect(await run({ id: 'ride', ftp: 250 })).toMatchObject({
        zones_not_moved: ['power'],
        warning: expect.stringContaining('did NOT follow')
      })

      const moved = [{ name: 'Mine', min: 0, max: 164 }]
      sportSettings.upsertSettings.mockResolvedValueOnce([
        { id: 'ride', ftp: 250, powerZones: moved }
      ])
      expect(await run({ id: 'ride', ftp: 250 })).not.toHaveProperty('zones_not_moved')
    })

    it('creates nothing for an unknown ID (CW-1346)', async () => {
      sportSettings.getByUserId.mockResolvedValue([])
      expect(await run({ id: 'gone', ftp: 250 })).toHaveProperty('error')
      expect(sportSettings.upsertSettings).not.toHaveBeenCalled()
    })

    it('moves calculated pace zones with the pace, and keeps custom ones', async () => {
      const zones = calculatePaceZones(4)
      sportSettings.getByUserId.mockResolvedValue([
        { id: 'run', thresholdPace: 4, paceZones: zones },
        { id: 'custom', thresholdPace: 4, paceZones: [{ name: 'Mine', min: 0, max: 3 }] }
      ])

      await run({ id: 'run', thresholdPace: 4.5 })
      await run({ id: 'custom', thresholdPace: 4.5 })

      const [moved, custom] = sportSettings.upsertSettings.mock.calls.map(([, [saved]]) => saved)
      expect(moved.paceZones).toEqual(calculatePaceZones(4.5))
      expect(custom).not.toHaveProperty('paceZones')
    })

    it('keeps a zone bound that the athlete moved by a few seconds (CW-1344)', async () => {
      const zones = calculatePaceZones(4)
      // Z2 up to 4:38/km in place of 4:41/km
      const paceZones = zones.map((zone, i) => (i === 1 ? { ...zone, max: 1000 / 278 } : zone))
      // Zones stored with a gap of 0.01 between them were calculated too
      const older = zones.map((zone, i) => (i > 0 ? { ...zone, min: zone.min + 0.01 } : zone))
      sportSettings.getByUserId.mockResolvedValue([
        { id: 'edited', thresholdPace: 4, paceZones },
        { id: 'older', thresholdPace: 4, paceZones: older }
      ])

      await run({ id: 'edited', thresholdPace: 4.5 })
      await run({ id: 'older', thresholdPace: 4.5 })

      const [kept, moved] = sportSettings.upsertSettings.mock.calls.map(([, [saved]]) => saved)
      expect(kept).not.toHaveProperty('paceZones')
      expect(moved.paceZones).toEqual(calculatePaceZones(4.5))
    })

    it('moves pace zones calculated on the settings page, and keeps edited ones (CW-1344)', async () => {
      const zones = buildPaceZonesFromThreshold(4)
      const edited = zones.map((zone, i) => (i === 2 ? { ...zone, max: zone.max + 0.02 } : zone))
      const renamed = zones.map((zone, i) => (i === 0 ? { ...zone, name: 'Mine' } : zone))
      sportSettings.getByUserId.mockResolvedValue([
        { id: 'run', thresholdPace: 4, paceZones: renamed },
        { id: 'edited', thresholdPace: 4, paceZones: edited }
      ])

      await run({ id: 'run', thresholdPace: 4.5 })
      await run({ id: 'edited', thresholdPace: 4.5 })

      const [moved, kept] = sportSettings.upsertSettings.mock.calls.map(([, [saved]]) => saved)
      const [first, ...others] = buildPaceZonesFromThreshold(4.5)
      expect(moved.paceZones).toEqual([{ ...first, name: 'Mine' }, ...others])
      expect(kept).not.toHaveProperty('paceZones')
    })

    it('rounds fractional integer thresholds when updating sport settings', async () => {
      sportSettings.getByUserId.mockResolvedValue([{ id: 'ride', ftp: 250 }])

      await run({ id: 'ride', ftp: 264.6, maxHr: 189.2, lthr: 171.8, restingHr: 49.6 })

      expect(sportSettings.upsertSettings).toHaveBeenCalledWith(
        userId,
        [
          expect.objectContaining({
            id: 'ride',
            ftp: 265,
            maxHr: 189,
            lthr: 172,
            restingHr: 50
          })
        ],
        expect.objectContaining({ $queryRaw: expect.any(Function) })
      )
    })
  })
})
