import { describe, expect, it } from 'vitest'
import { mergeColoredSegments } from '../../../../app/utils/map-segments'

describe('mergeColoredSegments', () => {
  it('merges contiguous segments with the same color into a single polyline', () => {
    const merged = mergeColoredSegments([
      {
        color: '#22c55e',
        points: [
          [1, 1],
          [2, 2]
        ]
      },
      {
        color: '#22c55e',
        points: [
          [2, 2],
          [3, 3]
        ]
      },
      {
        color: '#22c55e',
        points: [
          [3, 3],
          [4, 4]
        ]
      },
      {
        color: '#ef4444',
        points: [
          [4, 4],
          [5, 5]
        ]
      },
      {
        color: '#ef4444',
        points: [
          [5, 5],
          [6, 6]
        ]
      }
    ])

    expect(merged).toEqual([
      {
        color: '#22c55e',
        points: [
          [1, 1],
          [2, 2],
          [3, 3],
          [4, 4]
        ]
      },
      {
        color: '#ef4444',
        points: [
          [4, 4],
          [5, 5],
          [6, 6]
        ]
      }
    ])
  })

  it('keeps disconnected same-color segments separate across GPS gaps', () => {
    const merged = mergeColoredSegments([
      {
        color: '#22c55e',
        points: [
          [1, 1],
          [2, 2]
        ]
      },
      {
        color: '#22c55e',
        points: [
          [10, 10],
          [11, 11]
        ]
      }
    ])

    expect(merged).toHaveLength(2)
  })
})
