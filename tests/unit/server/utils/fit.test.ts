import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  extractFitStreams,
  parseFitFile,
  reconstructSessionFromRecords,
  toFitParserArrayBuffer
} from '../../../../server/utils/fit'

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
})
