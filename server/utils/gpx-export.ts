import { estimatePauseGapSeconds } from '../../shared/sample-clock'

/**
 * Utility for exporting workout data to GPX format
 */

/** A recording can begin some time after its session; the streams count from its first point. */
export function getGpxStartTime(
  workoutDate: Date,
  recordsStart?: string | null,
  manuallyEditedFields?: readonly string[]
): Date {
  if (manuallyEditedFields?.includes('date')) return workoutDate
  const start = recordsStart ? new Date(recordsStart) : null
  if (!start || Number.isNaN(start.getTime())) return workoutDate
  // Older exports have no edit history. Keep their fallback for moved sessions.
  if (!manuallyEditedFields && Math.abs(start.getTime() - workoutDate.getTime()) > 60 * 60 * 1000) {
    return workoutDate
  }
  return start
}

export function generateGPX(
  title: string,
  startTime: Date,
  latlngs: Array<[number, number] | null>,
  timeStream: number[],
  altitudes?: (number | null)[],
  heartrates?: number[],
  watts?: (number | null)[],
  gpsSampleIndices?: number[]
): string {
  if (!latlngs || latlngs.length === 0) {
    throw new Error('No GPS data available for GPX export')
  }

  // XML Header
  let gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="Coach Watts" version="1.1" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <metadata>
    <name>${escapeXml(title)}</name>
    <time>${startTime.toISOString()}</time>
  </metadata>
  <trk>
    <name>${escapeXml(title)}</name>
    <trkseg>`

  // Track Points
  const pauseThreshold = estimatePauseGapSeconds(timeStream ?? [])
  let previousTime: number | undefined
  let missing = 0
  let segmentHasPoints = false
  for (let i = 0; i < latlngs.length; i++) {
    const point = latlngs[i]
    if (!point || point.length < 2) {
      missing++
      continue
    }

    const lat = point[0]
    const lon = point[1]
    if (
      typeof lat !== 'number' ||
      !Number.isFinite(lat) ||
      typeof lon !== 'number' ||
      !Number.isFinite(lon)
    ) {
      missing++
      continue
    }

    const sample = gpsSampleIndices?.[i] ?? i
    const elapsedSec = timeStream?.[sample]
    const hasTime = typeof elapsedSec === 'number' && Number.isFinite(elapsedSec)
    const paused =
      hasTime && previousTime !== undefined && elapsedSec - previousTime > pauseThreshold
    previousTime = hasTime ? elapsedSec : undefined

    // A new segment, so that no reader draws a line across the gap. A single lost point is none:
    // recordings with a position in every other sample would fall apart into single points.
    if ((missing > 1 || paused) && segmentHasPoints) {
      gpx += `
    </trkseg>
    <trkseg>`
    }
    missing = 0
    segmentHasPoints = true

    const ele = altitudes?.[sample]
    const hasEle = typeof ele === 'number' && Number.isFinite(ele)
    const hr = heartrates?.[sample]
    // Streams hold 0 where the sensor gave nothing.
    const hasHr = typeof hr === 'number' && Number.isFinite(hr) && hr > 0
    const power = watts?.[sample]
    const hasPower = typeof power === 'number' && Number.isFinite(power)

    gpx += `
      <trkpt lat="${lat}" lon="${lon}">`

    if (hasEle) {
      gpx += `
        <ele>${ele}</ele>`
    }

    if (hasTime) {
      const pointTime = new Date(startTime.getTime() + elapsedSec * 1000)
      if (!Number.isNaN(pointTime.getTime())) {
        gpx += `
        <time>${pointTime.toISOString()}</time>`
      }
    }

    if (hasHr || hasPower) {
      gpx += `
        <extensions>`

      if (hasPower) {
        // No namespace of its own, against the schema: the plain name is the one Intervals.icu reads
        gpx += `
          <power>${Math.max(0, Math.round(power))}</power>`
      }

      if (hasHr) {
        gpx += `
          <gpxtpx:TrackPointExtension>
            <gpxtpx:hr>${Math.round(hr)}</gpxtpx:hr>
          </gpxtpx:TrackPointExtension>`
      }

      gpx += `
        </extensions>`
    }

    gpx += `
      </trkpt>`
  }

  gpx += `
    </trkseg>
  </trk>
</gpx>`

  return gpx
}

function escapeXml(unsafe: string): string {
  return unsafe.replace(/[<>&"']/g, (c) => {
    switch (c) {
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '&':
        return '&amp;'
      case '"':
        return '&quot;'
      case "'":
        return '&apos;'
      default:
        return c
    }
  })
}
