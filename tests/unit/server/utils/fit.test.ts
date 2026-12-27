import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  extractFitStreams,
  parseFitFile,
  reconstructSessionFromRecords,
  normalizeFitSession,
  toFitParserArrayBuffer
} from '../../../../server/utils/fit'
import { calculateLapSplits } from '../../../../server/utils/pacing'

const { parseMock, FitParserMock } = vi.hoisted(() => {
  const parseMock = vi.fn((_content: ArrayBuffer, callback: (error: any, data: any) => void) => {
    callback(undefined, {
      protocolVersion: 1,
      profileVersion: 1,
      activity: {},
      sessions: [],
      laps: [],
      records: [],
      events: [],
      device_infos: []
    })
  })
  class FitParserMock {
    parse = parseMock
  }
  return { parseMock, FitParserMock }
})

vi.mock('fit-file-parser', () => ({
  default: FitParserMock
}))

describe('toFitParserArrayBuffer', () => {
  it('returns the underlying ArrayBuffer without copying when Buffer owns it fully', () => {
    const owned = Buffer.allocUnsafe(64 * 1024)
    owned.fill(0xab)

    const result = toFitParserArrayBuffer(owned)

    expect(result).toBe(owned.buffer)
    expect(result.byteLength).toBe(owned.byteLength)
  })

  it('slices a copy when Buffer is a view into a larger ArrayBuffer', () => {
    const slab = new ArrayBuffer(32)
    const view = Buffer.from(slab, 8, 16)
    view.fill(0xcd)

    const result = toFitParserArrayBuffer(view)

    expect(result).not.toBe(slab)
    expect(result.byteLength).toBe(16)
    expect(new Uint8Array(result).every((b) => b === 0xcd)).toBe(true)
  })
})

describe('parseFitFile', () => {
  beforeEach(() => {
    parseMock.mockClear()
  })

  it('passes the owned ArrayBuffer through without an intermediate slice copy', async () => {
    const owned = Buffer.allocUnsafe(128 * 1024)
    owned.fill(0x11)

    await parseFitFile(owned)

    expect(parseMock).toHaveBeenCalledTimes(1)
    const passed = parseMock.mock.calls[0]?.[0]
    expect(passed).toBe(owned.buffer)
    expect(passed).toBeInstanceOf(ArrayBuffer)
  })

  it('passes a correctly sized ArrayBuffer copy for pooled/offset Buffer views', async () => {
    const slab = new ArrayBuffer(48)
    new Uint8Array(slab).fill(0x00)
    const view = Buffer.from(slab, 4, 20)
    view.fill(0x22)

    await parseFitFile(view)

    expect(parseMock).toHaveBeenCalledTimes(1)
    const passed = parseMock.mock.calls[0]?.[0] as ArrayBuffer
    expect(passed).toBeInstanceOf(ArrayBuffer)
    expect(passed).not.toBe(slab)
    expect(passed.byteLength).toBe(20)
    expect(new Uint8Array(passed).every((b) => b === 0x22)).toBe(true)
  })
})

describe('enhanced speed and altitude', () => {
  const record = (second: number, fields: Record<string, number>) => ({
    timestamp: new Date(Date.UTC(2026, 0, 1, 10, 0, second)),
    elapsed_time: second,
    distance: second * 10,
    ...fields
  })

  const expectStreams = (records: any[]) => {
    const streams = extractFitStreams(records)

    expect(streams.velocity).toEqual([0.2, 5, 6])
    expect(streams.altitude).toEqual([100, 101, 103])
    expect(streams.grade).toEqual([0, 10, 20])
    expect(streams.moving).toEqual([false, true, true])
  }

  it('reads records that carry only the enhanced fields', () => {
    expectStreams([
      record(0, { enhanced_speed: 0.2, enhanced_altitude: 100 }),
      record(1, { enhanced_speed: 5, enhanced_altitude: 101 }),
      record(2, { enhanced_speed: 6, enhanced_altitude: 103 })
    ])
  })

  it('reads records that carry only the legacy fields', () => {
    expectStreams([
      record(0, { speed: 0.2, altitude: 100 }),
      record(1, { speed: 5, altitude: 101 }),
      record(2, { speed: 6, altitude: 103 })
    ])
  })

  it('takes one sample per record from mixed records, preferring enhanced', () => {
    expectStreams([
      record(0, { speed: 0.2, altitude: 100 }),
      record(1, { speed: 4, enhanced_speed: 5, altitude: 90, enhanced_altitude: 101 }),
      record(2, { enhanced_speed: 6, altitude: 103 })
    ])
  })

  it('averages enhanced speed when reconstructing a session from records', () => {
    const session = reconstructSessionFromRecords([
      record(0, { enhanced_speed: 4 }),
      record(1, { speed: 6 })
    ])

    expect(session?.avg_speed).toBe(5)
  })

  it('takes the workout average speed from a session with only the enhanced field', () => {
    const workout = normalizeFitSession({ enhanced_avg_speed: 7.5 }, 'user', 'ride.fit')

    expect(workout.averageSpeed).toBe(7.5)
  })
})

describe('records with missing fields', () => {
  const record = (second: number, fields: Record<string, number> = {}) => ({
    timestamp: new Date(Date.UTC(2026, 0, 1, 10, 0, second)),
    elapsed_time: second,
    ...fields
  })

  it('keeps later distances at their own timestamp', () => {
    const streams = extractFitStreams([
      record(0, { distance: 0 }),
      record(10),
      record(20, { distance: 1000 })
    ])

    expect(streams.time).toEqual([0, 10, 20])
    expect(streams.distance).toEqual([0, 0, 1000])
    expect(calculateLapSplits(streams.time, streams.distance)).toMatchObject([
      { lap: 1, distance: 1000, time: 20 }
    ])
  })

  it('fills gaps in sensor values with 0', () => {
    const sensors = {
      speed: 5,
      heart_rate: 140,
      cadence: 90,
      power: 200,
      grade: 2,
      left_right_balance: 50,
      target_power: 210
    }
    const streams = extractFitStreams([
      record(0),
      record(1, sensors),
      record(2),
      record(3, sensors)
    ])

    expect(streams.velocity).toEqual([0, 5, 0, 5])
    expect(streams.heartrate).toEqual([0, 140, 0, 140])
    expect(streams.cadence).toEqual([0, 90, 0, 90])
    expect(streams.watts).toEqual([0, 200, 0, 200])
    expect(streams.grade).toEqual([0, 2, 0, 2])
    expect(streams.leftRightBalance).toEqual([0, 50, 0, 50])
    expect(streams.targetPower).toEqual([0, 210, 0, 210])
  })

  it('carries distance, altitude and position over gaps, including leading ones', () => {
    const streams = extractFitStreams([
      record(0),
      record(1, { distance: 10, altitude: 100, position_lat: 47.1, position_long: 19.1 }),
      record(2, { position_lat: 47.15 }),
      record(3, { distance: 30, altitude: 102, position_lat: 47.2, position_long: 19.2 })
    ])

    expect(streams.distance).toEqual([10, 10, 10, 30])
    expect(streams.altitude).toEqual([100, 100, 100, 102])
    expect(streams.latlng).toEqual([
      [47.1, 19.1],
      [47.1, 19.1],
      [47.1, 19.1],
      [47.2, 19.2]
    ])
  })

  it('still derives grade and moving', () => {
    const streams = extractFitStreams([
      record(0, { distance: 0, altitude: 100, speed: 5 }),
      record(1),
      record(2, { distance: 20, altitude: 102, speed: 5 })
    ])

    expect(streams.grade).toEqual([0, 0, 10])
    expect(streams.moving).toEqual([true, false, true])
  })

  it('leaves a field that the whole file lacks empty', () => {
    const streams = extractFitStreams([record(0, { heart_rate: 120 }), record(1)])

    expect(streams.heartrate).toEqual([120, 0])
    for (const key of ['distance', 'velocity', 'cadence', 'watts', 'altitude', 'latlng', 'grade']) {
      expect(streams[key]).toEqual([])
    }
  })

  it('skips records without a timestamp', () => {
    const streams = extractFitStreams([
      record(0, { power: 100 }),
      { elapsed_time: 1, power: 900 },
      record(2, { power: 200 })
    ])

    expect(streams.time).toEqual([0, 2])
    expect(streams.watts).toEqual([100, 200])
  })

  it('handles empty records and records without elapsed_time without fabricating grade/moving', () => {
    expect(extractFitStreams([])).toEqual({
      time: [],
      distance: [],
      velocity: [],
      heartrate: [],
      cadence: [],
      watts: [],
      altitude: [],
      latlng: [],
      grade: [],
      moving: [],
      leftRightBalance: [],
      targetPower: [],
      temp: []
    })

    const noTime = extractFitStreams([
      { timestamp: new Date('2026-01-01T10:00:00Z'), heart_rate: 120 },
      { timestamp: new Date('2026-01-01T10:00:01Z'), heart_rate: 130 }
    ])
    expect(noTime.time).toEqual([])
    expect(noTime.heartrate).toEqual([120, 130])
    expect(noTime.grade).toEqual([])
    expect(noTime.moving).toEqual([])
  })

  it('derives moving from cadence or watts when velocity is absent', () => {
    const byCadence = extractFitStreams([record(0, { cadence: 0 }), record(1, { cadence: 85 })])
    expect(byCadence.moving).toEqual([false, true])

    const byPower = extractFitStreams([record(0, { power: 0 }), record(1, { power: 210 })])
    expect(byPower.moving).toEqual([false, true])
  })
})

describe('a training stress score of 0 in a FIT session', () => {
  it('means that the device had no data', () => {
    const session = { start_time: new Date('2026-03-10T08:00:00Z'), training_stress_score: 0 }
    expect(normalizeFitSession(session, 'user-1', 'ride.fit').tss).toBeUndefined()
  })
})

describe('elapsed time of a paused recording (CW-1435)', () => {
  it('is kept next to the timer time', () => {
    const session = { sport: 'running', total_timer_time: 1200, total_elapsed_time: 1800 }
    expect(normalizeFitSession(session, 'user-1', 'run.fit')).toMatchObject({
      durationSec: 1200,
      elapsedTimeSec: 1800
    })
  })
})
