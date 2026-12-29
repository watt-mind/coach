import { estimatePauseGapSeconds } from '../../shared/sample-clock'
import { gpsSampleSpacing } from '../../shared/gps-sample-spacing'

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
  const positions: number[] = []
  latlngs.forEach((point, index) => {
    if (point && Number.isFinite(point[0]) && Number.isFinite(point[1])) positions.push(index)
  })
  const samples = positions.map((index) => gpsSampleIndices?.[index] ?? index)
  const spacing = gpsSampleSpacing(samples)
  const pauseThreshold = estimatePauseGapSeconds(
    spacing > 1 ? samples.map((sample) => timeStream?.[sample] ?? Number.NaN) : (timeStream ?? [])
  )
  let previousTime: number | undefined
  for (const [i, index] of positions.entries()) {
    const [lat, lon] = latlngs[index]!
    const sample = samples[i]!
    const elapsedSec = timeStream?.[sample]
    const hasTime = typeof elapsedSec === 'number' && Number.isFinite(elapsedSec)
    const paused =
      hasTime && previousTime !== undefined && elapsedSec - previousTime > pauseThreshold
    previousTime = hasTime ? elapsedSec : undefined

    // Allow a single lost fix on a dense track.
    if (i > 0 && (sample - samples[i - 1]! > Math.max(2, spacing) || paused)) {
      gpx += `
    </trkseg>
    <trkseg>`
    }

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
