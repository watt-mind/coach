import { describe, expect, it } from 'vitest'
import { generateGPX, getGpxStartTime } from '../../../../server/utils/gpx-export'

describe('generateGPX', () => {
  const start = new Date('2026-07-01T08:00:00.000Z')

  it('uses the first recording time unless the athlete corrected the start', () => {
    const late = '2026-07-01T09:05:00Z'
    expect(getGpxStartTime(start, late, ['title'])).toEqual(new Date(late))
    expect(getGpxStartTime(start, '2026-07-01T08:03:00Z', ['date'])).toBe(start)
    expect(getGpxStartTime(start, 'invalid', [])).toBe(start)
  })

  it('omits extensions and undefined/null elements when sensor streams are empty or sparse', () => {
    const gpx = generateGPX(
      'Morning Run',
      start,
      [
        [47.5, 19.04],
        [47.501, 19.041]
      ],
      [0, 10],
      [100, null as any],
      [],
      []
    )

    expect(gpx).not.toContain('undefined')
    expect(gpx).not.toContain('<ele>null</ele>')
    expect(gpx).not.toContain('<extensions>')
    expect(gpx).toContain('<ele>100</ele>')
    expect(gpx).toContain('<time>2026-07-01T08:00:00.000Z</time>')
    expect(gpx).toContain('<time>2026-07-01T08:00:10.000Z</time>')
  })

  it('handles streams of unequal length without throwing', () => {
    const gpx = generateGPX(
      'Unequal Streams Ride',
      start,
      [
        [47.5, 19.04],
        [47.501, 19.041],
        [47.502, 19.042]
      ],
      [0], // shorter than latlngs
      [120, 125], // shorter than latlngs
      [140.4], // shorter than latlngs
      [210, 220, 230, 240] // longer than latlngs
    )

    expect(gpx).not.toContain('undefined')
    expect(gpx).not.toContain('NaN')
    expect(gpx.match(/<trkpt /g)).toHaveLength(3)
    expect(gpx.match(/<time>2026-07-01T08:00:00\.000Z<\/time>/g)).toHaveLength(2) // metadata + pt 0
    expect(gpx).toContain('<gpxtpx:hr>140</gpxtpx:hr>')
    expect(gpx).toContain('<power>210</power>')
    expect(gpx).toContain('<power>220</power>')
    expect(gpx).toContain('<power>230</power>')
    expect(gpx).not.toContain('<power>240</power>')
  })

  it('starts a new track segment after a gap in the positions', () => {
    const gpx = generateGPX(
      'Tunnel',
      start,
      [null, [47.5, 19], [47.501, 19], null, null, [47.51, 19], [47.511, 19], null],
      [0, 1, 2, 3, 4, 5, 6, 7]
    )

    const segments = gpx.split('<trkseg>').slice(1)
    expect(segments.map((segment) => segment.match(/<trkpt /g)?.length)).toEqual([2, 2])
    expect(gpx.match(/<\/trkseg>/g)).toHaveLength(2)
  })

  it.each([
    [[0, 1, 2, 602, 603, 604], 2],
    [[0, 60, 120, 180, 240, 300], 1]
  ] as const)('splits a recording pause but keeps a slow GPS clock %j', (time, count) => {
    const points = time.map((_, i): [number, number] => [47.5 + i * 0.001, 19])
    const gpx = generateGPX('Ride', start, points, [...time])
    expect(gpx.match(/<trkseg>/g)).toHaveLength(count)
    expect(gpx.match(/<trkpt /g)).toHaveLength(time.length)
  })

  it('keeps one segment when every other sample has a position', () => {
    const gpx = generateGPX(
      'Sparse',
      start,
      [[47.5, 19], null, [47.501, 19], null, [47.502, 19]],
      [0, 1, 2, 3, 4]
    )
    expect(gpx.match(/<trkseg>/g)).toHaveLength(1)
  })

  it('keeps five-second GPS fixes connected on a one-second clock except through a tunnel', () => {
    const time = Array.from({ length: 31 }, (_, i) => i)
    const points = time.map((i): [number, number] | null =>
      i % 5 === 0 && i !== 15 ? [47.5 + i * 0.0001, 19] : null
    )
    const gpx = generateGPX('Ride', start, points, time)
    const segments = gpx.split('<trkseg>').slice(1)
    expect(segments.map((segment) => segment.match(/<trkpt /g)?.length)).toEqual([3, 3])
    expect(segments[1]).toContain('<time>2026-07-01T08:00:20.000Z</time>')
  })
})
