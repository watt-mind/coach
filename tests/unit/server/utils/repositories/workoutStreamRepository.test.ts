import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  sanitizeBooleanStreamArray,
  sanitizeFloatStreamArray,
  sanitizeIntStreamArray,
  splitLatlngPoints,
  workoutStreamRepository
} from '../../../../../server/utils/repositories/workoutStreamRepository'
import { generateGPX } from '../../../../../server/utils/gpx-export'
import { prisma } from '../../../../../server/utils/db'

const workoutStreamV2 = {
  upsert: vi.fn(),
  findMany: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn()
}

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workoutStream: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn()
    },
    $queryRaw: vi.fn(),
    get workoutStreamV2() {
      return workoutStreamV2
    }
  }
}))

const lateStreams = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { detectFromSavedStreams: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/thresholdDetectionService', () => ({
  thresholdDetectionService: { detectFromLateStreams: lateStreams, recheckAfterCorrection: vi.fn() }
}))

/** Flattened SQL text of the Nth prisma.$queryRaw call. */
function rawSqlOf(callIndex: number): string {
  const arg = vi.mocked(prisma.$queryRaw).mock.calls[callIndex]![0] as unknown as { sql: string }
  return arg.sql
}

/** Bind parameters of the Nth prisma.$queryRaw call. */
function rawValuesOf(callIndex: number): unknown[] {
  const arg = vi.mocked(prisma.$queryRaw).mock.calls[callIndex]![0] as unknown as {
    values: unknown[]
  }
  return arg.values
}

describe('workoutStreamRepository', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    workoutStreamV2.upsert.mockResolvedValue({ id: 'stream-1' })
  })

  it('aligns route, time and sensors on full, baseline and selected reads without shifting GPX twice', async () => {
    const points: Array<[number, number] | null> = [
      null,
      [47.1, 19.1],
      null,
      [47.3, 19.3],
      [47.4, 19.4],
      null
    ]
    await workoutStreamRepository.upsert('w', {
      latlng: points,
      time: [0, 5, 10, 15, 20, 25],
      heartrate: [90, 91, 92, 93, 94, 95],
      extrasMeta: { recordsStart: '2026-03-01T10:00:00Z' }
    })
    const { create } = workoutStreamV2.upsert.mock.calls.at(-1)![0]
    workoutStreamV2.findMany.mockImplementation(async ({ select }) => [
      select ? Object.fromEntries(Object.keys(select).map((key) => [key, create[key]])) : create
    ])
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ workoutId: 'w', hasData: true }])
    const full = await workoutStreamRepository.findByWorkoutId('w')
    const lean = await workoutStreamRepository.findByWorkoutId('w', { baselineOnly: true })
    const selected = await workoutStreamRepository.findByWorkoutId('w', {
      series: ['time', 'latlng']
    })
    workoutStreamV2.findMany.mockReset()
    for (const stream of [full, lean, selected]) expect(stream?.latlng).toEqual(points)
    const xml = generateGPX(
      'Ride',
      new Date('2026-03-01T10:00:00Z'),
      full!.latlng!,
      full!.time!,
      undefined,
      full!.heartrate!,
      undefined,
      (full!.extrasMeta as any)?.gpsSampleIndices
    )
    const track = xml.split('<trkpt')
    expect(track).toHaveLength(4)
    expect(track[1]).toContain('10:00:05.000Z')
    expect(track[2]).toContain('<gpxtpx:hr>93</gpxtpx:hr>')
    expect(track[3]).toContain('10:00:20.000Z')
  })

  it('preserves gaps when numeric series are decoded from JSON', async () => {
    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce([{ workoutId: 'w', hasData: true }])
      .mockResolvedValueOnce([
        { workoutId: 'w', time: '[0,1,2]', lat: '[47,null,48]', lng: '[19,null,20]' }
      ])
    const result = await workoutStreamRepository.findSeriesByWorkoutIds(['w'], ['latlng'], {
      numericJson: true
    })
    expect(result.get('w')).toMatchObject({ latlng: [[47, 19], null, [48, 20]], time: null })
  })

  it('never pairs a missing longitude with a fabricated zero', async () => {
    workoutStreamV2.findMany.mockResolvedValueOnce([
      { workoutId: 'w', time: [0, 1], lat: [47, 48], lng: [19] }
    ])
    expect((await workoutStreamRepository.findByWorkoutId('w'))?.latlng).toEqual([[47, 19], null])
  })

  describe('sanitizeIntStreamArray', () => {
    it('coerces null gaps to 0 while preserving array length', () => {
      expect(sanitizeIntStreamArray([null, null, 88, 90] as unknown as number[])).toEqual([
        0, 0, 88, 90
      ])
    })

    it('truncates float values for Int[] columns', () => {
      expect(sanitizeIntStreamArray([118.9, null] as unknown as number[])).toEqual([118, 0])
    })
  })

  describe('sanitizeFloatStreamArray', () => {
    it('coerces null gaps to 0 while preserving array length', () => {
      expect(sanitizeFloatStreamArray([null, null, 12.5, 90] as unknown as number[])).toEqual([
        0,
        0,
        12.5,
        90 + 1e-9
      ])
    })

    it('promotes whole numbers so Prisma accepts Float[] arrays', () => {
      const result = sanitizeFloatStreamArray([null, 100, 200.5] as unknown as number[])
      expect(result[0]).toBe(0)
      expect(result[1]).toBe(100 + 1e-9)
      expect(result[2]).toBe(200.5)
    })
  })

  describe('sanitizeBooleanStreamArray', () => {
    it('coerces null gaps to false', () => {
      expect(sanitizeBooleanStreamArray([null, true, false] as unknown as boolean[])).toEqual([
        false,
        true,
        false
      ])
    })
  })

  describe('splitLatlngPoints', () => {
    it('skips null lat/lng pairs from Intervals stream payloads', () => {
      expect(
        splitLatlngPoints([[48.85, 2.35], null, [48.86, 2.36], [48.87], 'invalid'] as unknown[])
      ).toEqual({
        lat: [48.85, 48.86],
        lng: [2.35, 2.36],
        gpsSampleIndices: [0, 2]
      })
    })
  })

  describe('upsert', () => {
    it('preserves omitted series while retaining create defaults', async () => {
      await workoutStreamRepository.upsert('workout-1', { hrZoneTimes: [1, 2], latlng: undefined })
      const { create, update } = workoutStreamV2.upsert.mock.calls.at(-1)![0]
      expect(update).toEqual({ hrZoneTimes: [1, 2], updatedAt: expect.any(Date) })
      expect(create).toMatchObject({ time: [], watts: [], lat: [], lng: [] })
    })

    it('writes supplied empty and sanitized series including coordinates', async () => {
      await workoutStreamRepository.upsert('workout-1', {
        time: [],
        cadence: [null, 88] as unknown as number[],
        latlng: [[48.85, 2.35], null] as unknown as [number, number][]
      })
      const { update } = workoutStreamV2.upsert.mock.calls.at(-1)![0]
      expect(update).toEqual({
        time: [],
        cadence: [0, 88],
        lat: [48.85],
        lng: [2.35],
        updatedAt: expect.any(Date)
      })
    })

    it('sanitizes nullable cadence values before writing to WorkoutStreamV2', async () => {
      await workoutStreamRepository.upsert('workout-1', {
        cadence: [null, null, 88, 90] as unknown as number[]
      })

      expect(workoutStreamV2.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            cadence: [0, 0, 88, 90]
          }),
          update: expect.objectContaining({
            cadence: [0, 0, 88, 90]
          })
        })
      )
    })

    it('sanitizes nullable distance values for Float[] columns', async () => {
      await workoutStreamRepository.upsert('workout-1', {
        distance: [null, null, 100, 200.5] as unknown as number[]
      })

      expect(workoutStreamV2.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            distance: [0, 0, 100 + 1e-9, 200.5]
          })
        })
      )
    })

    it('exports sensors at the original GPS indices and clears the mapping on replacement', async () => {
      const extrasMeta = { recordsStart: '2026-03-01T10:00:00Z' }
      await workoutStreamRepository.upsert('w', {
        extrasMeta,
        latlng: [null, [47.1, 19.1], null, [47.3, 19.3]] as any,
        time: [0, 5, 10, 15],
        altitude: [100, 101, 102, 103],
        heartrate: [120, 121, 122, 123],
        watts: [200, 201, 202, 203]
      })
      const { create, update } = workoutStreamV2.upsert.mock.calls.at(-1)![0]
      expect(create.extrasMeta).toEqual({ ...extrasMeta, gpsSampleIndices: [1, 3] })
      expect(update.extrasMeta).toEqual(create.extrasMeta)
      const points = update.lat.map((lat: number, i: number) => [lat, update.lng[i]])
      expect(points).toEqual([
        [47.1, 19.1],
        [47.3, 19.3]
      ])
      const gpx = generateGPX(
        'Ride',
        new Date(extrasMeta.recordsStart),
        points,
        update.time,
        update.altitude,
        update.heartrate,
        update.watts,
        update.extrasMeta.gpsSampleIndices
      )
      const last = gpx.split('<trkpt')[2]!
      expect(last).toContain('10:00:15.000Z')
      expect(last).toContain('<gpxtpx:hr>123</gpxtpx:hr>')
      expect(last).toContain('<power>203</power>')
      expect(last).toContain('<ele>103')
      workoutStreamV2.findUnique.mockResolvedValueOnce({ extrasMeta: update.extrasMeta })
      await workoutStreamRepository.upsert('w', { latlng: points })
      expect(workoutStreamV2.upsert.mock.calls.at(-1)![0].update.extrasMeta).toEqual(extrasMeta)
    })

    it('skips null lat/lng pairs when persisting GPS streams', async () => {
      await workoutStreamRepository.upsert('workout-1', {
        latlng: [[48.85, 2.35], null, [48.86, 2.36]] as unknown as [number, number][]
      })

      expect(workoutStreamV2.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            lat: [48.85, 48.86],
            lng: [2.35, 2.36]
          })
        })
      )
    })

    // CW-1053: two writers both take the create branch and the loser hits workoutId.
    it('retries once when a concurrent writer wins the insert', async () => {
      workoutStreamV2.upsert.mockRejectedValueOnce(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
      )

      await expect(workoutStreamRepository.upsert('workout-1', { watts: [200] })).resolves.toEqual({
        id: 'stream-1'
      })

      expect(workoutStreamV2.upsert).toHaveBeenCalledTimes(2)
      const { update } = workoutStreamV2.upsert.mock.calls[1]![0]
      expect(update.watts).toEqual([200])
      expect(update).not.toHaveProperty('heartrate')
    })

    it('does not retry other errors, and retries a P2002 only once', async () => {
      workoutStreamV2.upsert.mockRejectedValueOnce(new Error('connection lost'))
      await expect(workoutStreamRepository.upsert('workout-1', {})).rejects.toThrow(
        'connection lost'
      )
      expect(workoutStreamV2.upsert).toHaveBeenCalledTimes(1)

      workoutStreamV2.upsert.mockClear()
      const conflict = Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
      workoutStreamV2.upsert.mockRejectedValueOnce(conflict).mockRejectedValueOnce(conflict)
      await expect(workoutStreamRepository.upsert('workout-1', {})).rejects.toBe(conflict)
      expect(workoutStreamV2.upsert).toHaveBeenCalledTimes(2)
    })

    it.each([
      ['the first recording', [], [0, 1], 1],
      ['a recording that was there', [{ watts: true }], [0, 1], 0],
      ['the first power of a recording', [{ heartrate: true, watts: false }], [0, 1], 1],
      ['an empty recording', [], [], 0]
    ])('looks for thresholds after %s', async (_name, stored, time, checks) => {
      vi.mocked(prisma.$queryRaw).mockResolvedValue(stored)
      await workoutStreamRepository.upsert('w', { time, watts: time.map(() => 300) })
      vi.mocked(prisma.$queryRaw).mockReset()
      expect(lateStreams).toHaveBeenCalledTimes(checks)
    })

    it('uses scalar workoutId and minimal select on upsert', async () => {
      await workoutStreamRepository.upsert('workout-1', { time: [0, 1], watts: [200, 210] })
      const args = workoutStreamV2.upsert.mock.calls.at(-1)![0]
      expect(args.create.workoutId).toBe('workout-1')
      expect(args.create.workout).toBeUndefined()
      expect(args.select).toEqual({ id: true, workoutId: true, updatedAt: true })
    })
  })

  describe('updateMetadata (Finding 2)', () => {
    it('selects only id on WorkoutStreamV2 and legacy WorkoutStream metadata updates', async () => {
      workoutStreamV2.findUnique.mockResolvedValueOnce({ id: 'v2-1' })
      workoutStreamV2.update.mockResolvedValueOnce({ id: 'v2-1' })

      await workoutStreamRepository.updateMetadata('workout-1', { hrZoneTimes: [10, 20] })

      expect(workoutStreamV2.update).toHaveBeenCalledWith({
        where: { workoutId: 'workout-1' },
        data: { hrZoneTimes: [10, 20], updatedAt: expect.any(Date) },
        select: { id: true }
      })

      workoutStreamV2.findUnique.mockResolvedValueOnce(null)
      vi.mocked(prisma.workoutStream.findUnique).mockResolvedValueOnce({ id: 'v1-1' } as any)
      vi.mocked(prisma.workoutStream.update).mockResolvedValueOnce({ id: 'v1-1' } as any)

      await workoutStreamRepository.updateMetadata('workout-2', { powerZoneTimes: [5, 15] })

      expect(prisma.workoutStream.update).toHaveBeenCalledWith({
        where: { workoutId: 'workout-2' },
        data: { powerZoneTimes: [5, 15], updatedAt: expect.any(Date) },
        select: { id: true }
      })
    })
  })

  describe('existsByWorkoutId (Finding 5)', () => {
    it('checks presence via SQL without reading full stream rows', async () => {
      vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([
        {
          id: 'stream-1',
          workoutId: 'workout-1',
          createdAt: new Date(),
          updatedAt: new Date(),
          hasData: true
        }
      ] as any)

      await expect(workoutStreamRepository.existsByWorkoutId('workout-1')).resolves.toBe(true)
      expect(workoutStreamV2.findMany).not.toHaveBeenCalled()
      expect(prisma.workoutStream.findUnique).not.toHaveBeenCalled()

      vi.mocked(prisma.$queryRaw)
        .mockResolvedValueOnce([] as any)
        .mockResolvedValueOnce([] as any)
      await expect(workoutStreamRepository.existsByWorkoutId('workout-missing')).resolves.toBe(
        false
      )
    })
  })

  describe('findZoneTimesByWorkoutIds and findZoneFallbackSeriesByWorkoutIds (Finding 6)', () => {
    beforeEach(() => {
      workoutStreamV2.findMany.mockResolvedValue([])
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([])
    })

    it('reads only cached zone columns without series arrays', async () => {
      workoutStreamV2.findMany.mockResolvedValueOnce([
        { workoutId: 'w1', hrZoneTimes: [1, 2, 3, 4, 5], powerZoneTimes: [5, 4, 3, 2, 1] }
      ])

      const map = await workoutStreamRepository.findZoneTimesByWorkoutIds(['w1'])

      expect(workoutStreamV2.findMany).toHaveBeenCalledWith({
        where: { workoutId: { in: ['w1'] } },
        select: { workoutId: true, hrZoneTimes: true, powerZoneTimes: true }
      })
      expect(prisma.workoutStream.findMany).not.toHaveBeenCalled()
      expect(map.get('w1')).toEqual({
        hrZoneTimes: [1, 2, 3, 4, 5],
        powerZoneTimes: [5, 4, 3, 2, 1]
      })
    })

    it('reads only time plus requested heartrate/watts in fallback series', async () => {
      workoutStreamV2.findMany.mockResolvedValueOnce([
        { workoutId: 'w1', time: [0, 1], heartrate: [120, 125] }
      ])

      const map = await workoutStreamRepository.findZoneFallbackSeriesByWorkoutIds(['w1'], {
        heartrate: true,
        watts: false
      })

      expect(workoutStreamV2.findMany).toHaveBeenCalledWith({
        where: { workoutId: { in: ['w1'] } },
        select: { workoutId: true, time: true, heartrate: true }
      })
      expect(map.get('w1')).toEqual({ time: [0, 1], heartrate: [120, 125], watts: null })
    })
  })

  describe('findManyByWorkoutIds', () => {
    beforeEach(() => {
      workoutStreamV2.findMany.mockResolvedValue([])
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([] as any)
    })

    it('fetches every column when no `fields` option is given (default/full behavior)', async () => {
      workoutStreamV2.findMany.mockResolvedValue([
        { workoutId: 'workout-1', time: [0, 1], watts: [100, 110], lat: [], lng: [] }
      ])

      await workoutStreamRepository.findManyByWorkoutIds(['workout-1'])

      expect(workoutStreamV2.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { workoutId: { in: ['workout-1'] } }
        })
      )
      // No `select` key at all -- Prisma returns every column.
      const call = workoutStreamV2.findMany.mock.calls[0]![0]
      expect(call.select).toBeUndefined()
    })

    it('passes an explicit `select` limited to the mandatory baseline plus requested fields', async () => {
      workoutStreamV2.findMany.mockResolvedValue([
        {
          workoutId: 'workout-1',
          time: [0, 1],
          heartrate: [90, 95],
          watts: [100, 110],
          velocity: [1, 2],
          lat: [],
          lng: [],
          hrZoneTimes: null,
          powerZoneTimes: null,
          distance: [0, 10]
        }
      ])

      await workoutStreamRepository.findManyByWorkoutIds(['workout-1'], { fields: ['distance'] })

      expect(workoutStreamV2.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { workoutId: { in: ['workout-1'] } },
          select: expect.objectContaining({
            // mandatory baseline required by hasUsableStreamData()
            time: true,
            heartrate: true,
            watts: true,
            velocity: true,
            lat: true,
            lng: true,
            hrZoneTimes: true,
            powerZoneTimes: true,
            // explicitly requested extra field
            distance: true
          })
        })
      )

      // Fields never requested (and not part of the mandatory baseline)
      // must not be present in the select at all.
      const call = workoutStreamV2.findMany.mock.calls[0]![0]
      expect(call.select.cadence).toBeUndefined()
      expect(call.select.lapSplits).toBeUndefined()
      expect(call.select.extrasMeta).toBeUndefined()
    })

    it('bounds simultaneous recording queries while preserving V2 and legacy order', async () => {
      const ids = Array.from({ length: 5000 }, (_, i) => String(i))
      let active = 0
      let peak = 0
      const read =
        (legacy: boolean) =>
        async ({ where }: any) => {
          peak = Math.max(peak, ++active)
          await Promise.resolve()
          active--
          return where.workoutId.in
            .filter((id: string) => legacy || Number(id) % 2 === 0)
            .map((workoutId: string) => ({ workoutId, time: [0, 1], watts: [Number(workoutId)] }))
        }
      workoutStreamV2.findMany.mockImplementation(read(false))
      vi.mocked(prisma.workoutStream.findMany).mockImplementation(read(true) as any)
      const results = await workoutStreamRepository.findManyByWorkoutIds(ids)
      const ordered = [
        ...ids.filter((id) => Number(id) % 2 === 0),
        ...ids.filter((id) => Number(id) % 2 === 1)
      ]
      expect([...results.values()].map((row) => row.watts?.[0])).toEqual(ordered.map(Number))
      expect(peak).toBeLessThanOrEqual(2)
    })

    it('splits a large IN(...) clause into chunks of at most 200 IDs', async () => {
      const workoutIds = Array.from({ length: 450 }, (_, i) => `workout-${i}`)

      await workoutStreamRepository.findManyByWorkoutIds(workoutIds)

      expect(workoutStreamV2.findMany).toHaveBeenCalledTimes(3)
      const callSizes = workoutStreamV2.findMany.mock.calls.map(
        (call: any[]) => call[0].where.workoutId.in.length
      )
      expect(callSizes).toEqual([200, 200, 50])
    })

    it('falls back to the legacy V1 table (with the same lean select) for workouts missing a V2 row', async () => {
      workoutStreamV2.findMany.mockResolvedValue([])
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
        { workoutId: 'workout-legacy', time: [0, 1], watts: [120], latlng: [] }
      ] as any)

      const streams = await workoutStreamRepository.findManyByWorkoutIds(['workout-legacy'], {
        fields: ['distance']
      })

      expect(prisma.workoutStream.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { workoutId: { in: ['workout-legacy'] } },
          select: expect.objectContaining({
            time: true,
            heartrate: true,
            watts: true,
            velocity: true,
            latlng: true,
            hrZoneTimes: true,
            powerZoneTimes: true,
            distance: true
          })
        })
      )
      expect(streams.get('workout-legacy')).toBeTruthy()
    })
  })

  // CW-296: `fields: []` means "does this workout have usable streams at all?".
  // Callers: trigger/deduplicate-workouts.ts and duplicate-promotion.ts,
  // both of which only test `workout.streams` for truthiness.
  describe('findManyByWorkoutIds (presence-only, `fields: []`)', () => {
    beforeEach(() => {
      vi.mocked(prisma.$queryRaw).mockResolvedValue([] as any)
    })

    it.each([true, false])(
      'projects velocity presence on V2 or legacy fallback (V2 %s)',
      async (v2) => {
        if (!v2) vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([])
        vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([
          { id: 's', workoutId: 'w', hasData: true, hasVelocity: true }
        ])
        const result = await workoutStreamRepository.findByWorkoutId('w', { fields: [] })
        expect(result).toMatchObject({ hasVelocity: true, velocity: null })
        expect(rawSqlOf(v2 ? 0 : 1)).toContain('AS "hasVelocity"')
      }
    )
    it.each([
      [true, true],
      [true, false],
      [false, true],
      [false, false]
    ])('projects map or heart rate presence from V2 %s, expected %s', async (v2, present) => {
      if (!v2) vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([])
      vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([
        { id: 's', workoutId: 'w', hasData: true, hasMapOrHeartRate: present }
      ])
      const result = await workoutStreamRepository.findByWorkoutId('w', { fields: [] })
      expect(result).toMatchObject({ hasMapOrHeartRate: present, latlng: null, heartrate: null })
      expect(rawSqlOf(v2 ? 0 : 1)).toContain('AS "hasMapOrHeartRate"')
    })
    it('never selects a series column: it probes usability in SQL instead', async () => {
      vi.mocked(prisma.$queryRaw).mockResolvedValue([
        {
          id: 'stream-1',
          workoutId: 'workout-1',
          createdAt: new Date(),
          updatedAt: new Date(),
          hasData: true
        }
      ] as any)

      const streams = await workoutStreamRepository.findManyByWorkoutIds(['workout-1'], {
        fields: []
      })

      // The wide findMany that produced the Sentry slow query is gone.
      expect(workoutStreamV2.findMany).not.toHaveBeenCalled()
      expect(prisma.workoutStream.findMany).not.toHaveBeenCalled()

      const sql = rawSqlOf(0)
      expect(sql).toContain('"WorkoutStreamV2"')
      expect(sql).toContain('pg_column_size("time")')
      expect(sql).toContain('AS "hasData"')
      expect(rawValuesOf(0)).toEqual(['workout-1'])

      const stream = streams.get('workout-1')
      expect(stream).toBeTruthy()
      expect(stream!.workoutId).toBe('workout-1')
      // Presence-only streams carry no payload by design.
      expect(stream!.time).toBeNull()
      expect(stream!.watts).toBeNull()
      expect(stream!.latlng).toBeNull()
      expect(stream!.hrZoneTimes).toBeNull()
    })

    it('omits workouts whose V2 row exists but holds no usable data', async () => {
      vi.mocked(prisma.$queryRaw)
        .mockResolvedValueOnce([
          {
            id: 'stream-empty',
            workoutId: 'workout-empty',
            createdAt: new Date(),
            updatedAt: new Date(),
            hasData: false
          }
        ] as any)
        .mockResolvedValueOnce([] as any)

      const streams = await workoutStreamRepository.findManyByWorkoutIds(['workout-empty'], {
        fields: []
      })

      expect(streams.size).toBe(0)
    })

    it('falls back to the legacy V1 table for workouts with no usable V2 row', async () => {
      vi.mocked(prisma.$queryRaw)
        .mockResolvedValueOnce([] as any)
        .mockResolvedValueOnce([
          {
            id: 'v1-stream',
            workoutId: 'workout-legacy',
            createdAt: new Date(),
            updatedAt: new Date(),
            hasData: true
          }
        ] as any)

      const streams = await workoutStreamRepository.findManyByWorkoutIds(['workout-legacy'], {
        fields: []
      })

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2)
      const v1Sql = rawSqlOf(1)
      expect(v1Sql).toContain('"WorkoutStream"')
      expect(v1Sql).toContain(`jsonb_typeof("time") = 'array'`)
      expect(rawValuesOf(1)).toEqual(['workout-legacy'])
      expect(streams.get('workout-legacy')).toBeTruthy()
    })

    it('skips the V1 probe entirely when every workout has usable V2 data', async () => {
      vi.mocked(prisma.$queryRaw).mockResolvedValue([
        {
          id: 'stream-1',
          workoutId: 'workout-1',
          createdAt: new Date(),
          updatedAt: new Date(),
          hasData: true
        }
      ] as any)

      await workoutStreamRepository.findManyByWorkoutIds(['workout-1'], { fields: [] })

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
    })

    it('chunks the presence probe at 200 IDs per query', async () => {
      const workoutIds = Array.from({ length: 450 }, (_, i) => `workout-${i}`)

      await workoutStreamRepository.findManyByWorkoutIds(workoutIds, { fields: [] })

      // 3 V2 probes; every ID is unresolved so 3 more V1 probes follow.
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(6)
      expect(rawValuesOf(0)).toHaveLength(200)
      expect(rawValuesOf(1)).toHaveLength(200)
      expect(rawValuesOf(2)).toHaveLength(50)
    })

    it('returns an empty map without querying for an empty ID list', async () => {
      const streams = await workoutStreamRepository.findManyByWorkoutIds([], { fields: [] })

      expect(streams.size).toBe(0)
      expect(prisma.$queryRaw).not.toHaveBeenCalled()
    })
  })

  describe('findSeriesByWorkoutIds', () => {
    const probe = (workoutId: string, hasData: boolean) => ({ workoutId, hasData })

    it('reads only the named series, from the table that holds usable data', async () => {
      vi.mocked(prisma.$queryRaw)
        .mockResolvedValueOnce([probe('w-v2', true), probe('w-empty', false)])
        .mockResolvedValueOnce([probe('w-v1', true)])
      workoutStreamV2.findMany.mockResolvedValue([{ workoutId: 'w-v2', watts: [200] }])
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
        { workoutId: 'w-v1', watts: [180] }
      ] as any)

      const streams = await workoutStreamRepository.findSeriesByWorkoutIds(
        ['w-v2', 'w-v1', 'w-empty'],
        ['time', 'watts', 'distance']
      )

      const select = { workoutId: true, time: true, watts: true, distance: true }
      expect(workoutStreamV2.findMany).toHaveBeenCalledWith({
        where: { workoutId: { in: ['w-v2'] } },
        select
      })
      expect(prisma.workoutStream.findMany).toHaveBeenCalledWith({
        where: { workoutId: { in: ['w-v1'] } },
        select
      })
      expect([...streams.keys()]).toEqual(['w-v2', 'w-v1'])
      expect(streams.get('w-v2')).toMatchObject({ watts: [200], heartrate: null })
      expect(streams.get('w-v1')).toMatchObject({ watts: [180] })
    })
  })

  describe('findWattsByWorkoutIds', () => {
    it('decodes numeric text with aligned null repairs and falls back to legacy rows', async () => {
      vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([
        { workoutId: 'a', watts: '[3,null,5]', time: '[0,1,2]' }
      ])
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValueOnce([
        { workoutId: 'b', watts: [2, 4] }
      ] as any)
      const rows = await workoutStreamRepository.findWattsByWorkoutIds(['a', 'b'], {
        numericJson: true
      })
      expect(rawSqlOf(0)).toContain('array_to_json("watts")::text')
      expect(rows.get('a')).toMatchObject({ watts: [3, 0, 5], time: [0, 1, 2] })
      expect(rows.get('b')?.watts).toEqual([2, 4])
    })
    beforeEach(() => {
      workoutStreamV2.findMany.mockResolvedValue([])
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([] as any)
    })

    it('returns an empty map without querying when given no IDs', async () => {
      const watts = await workoutStreamRepository.findWattsByWorkoutIds([])

      expect(watts.size).toBe(0)
      expect(workoutStreamV2.findMany).not.toHaveBeenCalled()
      expect(prisma.workoutStream.findMany).not.toHaveBeenCalled()
    })

    it('reads watts from WorkoutStreamV2 and selects only the watts and time columns', async () => {
      workoutStreamV2.findMany.mockResolvedValue([
        { workoutId: 'workout-1', watts: [100, 110, 120] }
      ])

      const watts = await workoutStreamRepository.findWattsByWorkoutIds(['workout-1'])

      expect(workoutStreamV2.findMany).toHaveBeenCalledWith({
        where: { workoutId: { in: ['workout-1'] } },
        select: { workoutId: true, watts: true, time: true, updatedAt: true }
      })
      expect(watts.get('workout-1')).toEqual({ watts: [100, 110, 120], time: null })
      // V2 covered every ID, so the legacy table is never touched.
      expect(prisma.workoutStream.findMany).not.toHaveBeenCalled()
    })

    it('falls back to the legacy V1 table for workouts with no usable V2 watts', async () => {
      workoutStreamV2.findMany.mockResolvedValue([
        { workoutId: 'workout-v2', watts: [200] },
        // Present in V2 but with no power series -- must still fall back.
        { workoutId: 'workout-empty-v2', watts: [] }
      ])
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
        { workoutId: 'workout-empty-v2', watts: [150] },
        { workoutId: 'workout-v1-only', watts: [175] }
      ] as any)

      const watts = await workoutStreamRepository.findWattsByWorkoutIds([
        'workout-v2',
        'workout-empty-v2',
        'workout-v1-only'
      ])

      expect(prisma.workoutStream.findMany).toHaveBeenCalledWith({
        where: { workoutId: { in: ['workout-empty-v2', 'workout-v1-only'] } },
        select: { workoutId: true, watts: true, time: true, updatedAt: true }
      })
      expect(watts.get('workout-v2')).toEqual({ watts: [200], time: null })
      expect(watts.get('workout-empty-v2')).toEqual({ watts: [150], time: null })
      expect(watts.get('workout-v1-only')).toEqual({ watts: [175], time: null })
    })

    it('omits workouts that have no power data in either table', async () => {
      workoutStreamV2.findMany.mockResolvedValue([{ workoutId: 'workout-hr-only', watts: [] }])
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
        { workoutId: 'workout-hr-only', watts: null }
      ] as any)

      const watts = await workoutStreamRepository.findWattsByWorkoutIds([
        'workout-hr-only',
        'workout-no-streams'
      ])

      expect(watts.size).toBe(0)
    })

    it('splits a large IN(...) clause into chunks of at most 200 IDs', async () => {
      const workoutIds = Array.from({ length: 450 }, (_, i) => `workout-${i}`)

      await workoutStreamRepository.findWattsByWorkoutIds(workoutIds)

      expect(workoutStreamV2.findMany).toHaveBeenCalledTimes(3)
      const callSizes = workoutStreamV2.findMany.mock.calls.map(
        (call: any[]) => call[0].where.workoutId.in.length
      )
      expect(callSizes).toEqual([200, 200, 50])
    })
  })
})

it('preserves non-finite numeric series and repairs nulls at their original indices', async () => {
  vi.mocked(prisma.$queryRaw)
    .mockResolvedValueOnce([{ workoutId: 'a', hasData: true }])
    .mockResolvedValueOnce([{ workoutId: 'a', distance: '[0,null,"NaN","Infinity","-Infinity"]' }])
  const data = await workoutStreamRepository.findSeriesByWorkoutIds(['a'], ['distance'], {
    numericJson: true
  })
  expect(data.get('a')?.distance).toEqual([0, 0, NaN, Infinity, -Infinity])
})
