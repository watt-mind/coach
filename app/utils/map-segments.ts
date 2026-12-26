export interface ColoredMapSegment {
  points: [number, number][]
  color: string
}

function samePoint(a: [number, number] | undefined, b: [number, number] | undefined): boolean {
  return Boolean(a && b && a[0] === b[0] && a[1] === b[1])
}

/**
 * Merges consecutive polyline segments that share the same color and connect end-to-start,
 * drastically reducing the number of Leaflet `<LPolyline>` layers mounted for heatmap routes.
 */
export function mergeColoredSegments(segments: ColoredMapSegment[]): ColoredMapSegment[] {
  const merged: ColoredMapSegment[] = []

  for (const segment of segments) {
    if (segment.points.length < 2) continue

    const previous = merged[merged.length - 1]
    const previousEnd = previous?.points[previous.points.length - 1]
    const nextStart = segment.points[0]

    if (previous && previous.color === segment.color && samePoint(previousEnd, nextStart)) {
      previous.points.push(...segment.points.slice(1))
    } else {
      merged.push({
        color: segment.color,
        points: [...segment.points]
      })
    }
  }

  return merged
}
