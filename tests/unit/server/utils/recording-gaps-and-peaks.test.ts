import { describe, expect, it, vi } from 'vitest'

import {
  calculateSegmentMetricsFromStreams,
  findWindowIndices
} from '../../../../server/utils/analytics/segment-summary'
import { computePowerCurveWindows } from '../../../../server/utils/power-curve'
import { detectClimbs } from '../../../../server/utils/climb-detection'
import { generateGPX } from '../../../../server/utils/gpx-export'
import { sanitizeFloatStreamArray } from '../../../../server/utils/repositories/workoutStreamRepository'
import { pbDetectionService } from '../../../../server/utils/services/pbDetectionService'
import { mergeRefreshedStreams } from '../../../../server/utils/workout-refresh'
import { measuredAltitude } from '../../../../shared/altitude-gaps'

vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({ logger: { log: vi.fn(), error: vi.fn() } }))

const seconds = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i)

// What the map page asks for when a peak is selected
function selectPeak(time: number[], watts: number[], duration: number) {
  const peak = computePowerCurveWindows(watts, time).find((p) => p.duration === duration)!
  const window = { startTime: peak.endTime - peak.duration, endTime: peak.endTime }
  const { startIdx, endIdx } = findWindowIndices(time, window)!
  const segment = calculateSegmentMetricsFromStreams({ time, watts }, startIdx, endIdx, window, {
    pausesAsZero: true
  })
  return { peak, segment }
}

describe('a selected peak effort', () => {
  it('keeps the first sample of the recording', () => {
    const time = seconds(0, 120)
    const watts = time.map((t) => (t === 0 ? 300 : t < 5 ? 200 : 100))
    const { peak, segment } = selectPeak(time, watts, 5)

    expect(peak.power).toBe(220)
    expect(segment).toMatchObject({ durationSec: 5, averageWatts: 220 })
  })

  it('counts a stop as the power curve does', () => {
    const time = [...seconds(0, 20), ...seconds(620, 30)]
    const { peak, segment } = selectPeak(
      time,
      time.map(() => 200),
      60
    )

    expect(segment.durationSec).toBe(60)
    expect(Math.round(segment.averageWatts!)).toBe(peak.power)
    expect(peak.power).toBeLessThan(200)
  })
})

describe('missing altitude', () => {
  const stored = sanitizeFloatStreamArray([100, null, 100])

  it('stays apart from a recorded height of 0', () => {
    expect(measuredAltitude(stored)[1]).toBeNull()
    expect(measuredAltitude(sanitizeFloatStreamArray([0]))[0]).not.toBeNull()
  })

  it('makes no climb in a segment or in the list of climbs', () => {
    const segment = calculateSegmentMetricsFromStreams(
      { time: [0, 1, 2], altitude: measuredAltitude(stored) },
      0,
      2
    )
    expect(segment.elevationGain).toBe(0)

    const time = seconds(0, 600)
    const altitude = time.map((t) => (t >= 200 && t < 260 ? 0 : 500))
    expect(
      detectClimbs(
        time,
        altitude,
        time.map((t) => t * 5)
      )
    ).toEqual([])
  })

  it('writes no height into the GPX point', () => {
    const point: [number, number] = [47, 19]
    const gpx = generateGPX(
      'Ride',
      new Date('2026-01-01T00:00:00Z'),
      [point, point, point],
      [0, 1, 2],
      measuredAltitude(stored)
    )
    expect(gpx.match(/<ele>/g)).toHaveLength(2)
  })

  it('is kept when a new file leaves the altitude out', () => {
    const { streams } = mergeRefreshedStreams(
      { time: [0, 1, 2], watts: [100, 100, 100] },
      { time: [0, 1, 2], altitude: stored },
      0
    )
    expect((streams as any).altitude).toEqual([stored[0], null, stored[2]])
  })
})

describe('record candidates', () => {
  const time = seconds(0, 1531)

  it('does not offer a power record without power', () => {
    const candidates = pbDetectionService.collectCandidates({
      type: 'Ride',
      streams: { time, watts: time.map(() => 0) }
    })
    expect(candidates).toEqual([])
  })

  it('takes a treadmill run for a run', () => {
    const candidates = pbDetectionService.collectCandidates({
      type: 'Treadmill',
      streams: { time, distance: time.map((t) => (t * 5100) / 1530) }
    })
    expect(candidates.map(({ type }) => type)).toContain('RUN_5K')
  })
})
