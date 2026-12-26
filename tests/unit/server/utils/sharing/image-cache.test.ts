import { describe, expect, it } from 'vitest'
import { buildWorkoutImageCacheKey } from '../../../../../server/utils/sharing/image-cache'

const baseWorkout = {
  id: 'workout-1',
  title: 'Morning Ride',
  type: 'Ride',
  date: new Date('2026-03-08T08:00:00Z'),
  durationSec: 3600,
  distanceMeters: 25000,
  averageHr: 145,
  averageWatts: 210,
  averageSpeed: 7,
  streams: {
    latlng: [
      [47.5, 19.04],
      [47.5005, 19.041]
    ],
    heartrate: [120, 132, 145]
  }
}

describe('workout image cache key', () => {
  it('returns a stable key for the same render inputs', () => {
    const first = buildWorkoutImageCacheKey({
      workout: baseWorkout,
      style: 'pulse',
      variant: 'default',
      ratio: 'story'
    })
    const second = buildWorkoutImageCacheKey({
      workout: baseWorkout,
      style: 'pulse',
      variant: 'default',
      ratio: 'story'
    })

    expect(first).toBe(second)
    expect(first).toContain('share:image:share-image-v2:workout-1:pulse:default:story:')
  })

  it('changes when render-relevant workout data changes', () => {
    const first = buildWorkoutImageCacheKey({
      workout: baseWorkout,
      style: 'pulse',
      variant: 'default',
      ratio: 'story'
    })
    const second = buildWorkoutImageCacheKey({
      workout: {
        ...baseWorkout,
        title: 'Evening Ride'
      },
      style: 'pulse',
      variant: 'default',
      ratio: 'story'
    })

    expect(first).not.toBe(second)
  })
})

it('renders and caches distance and pace in the owner’s units', async () => {
  const { imageGenerator } = await import('../../../../../server/utils/sharing/image-generator')
  const workout = {
    ...baseWorkout,
    streams: null,
    distanceMeters: 1609.344,
    durationSec: 480,
    averageSpeed: null,
    distanceUnits: 'Miles'
  }
  const options = { style: 'map', variant: 'default', ratio: 'story' } as const
  expect.soft(buildWorkoutImageCacheKey({ ...options, workout })).not.toBe(
    buildWorkoutImageCacheKey({
      ...options,
      workout: { ...workout, distanceUnits: 'Kilometers' }
    })
  )
  for (const averageSpeed of [null, 1609.344 / 480]) {
    expect(imageGenerator.prepareImageData({ ...workout, averageSpeed })).toMatchObject({
      heroValue: '1.0',
      heroUnit: 'MI',
      stat1Value: '8:00',
      stat1Unit: '/MI'
    })
  }
})

it('keys images by recording revision without serializing any samples', () => {
  const key = (updatedAt: string, heartrate: number[]) =>
    buildWorkoutImageCacheKey({
      workout: { ...baseWorkout, streams: { id: 's', updatedAt, heartrate } },
      style: 'pulse',
      variant: 'default',
      ratio: 'story'
    })
  expect(key('2026-01-01', [90])).not.toBe(key('2026-01-02', [90]))
  expect(key('2026-01-01', [90])).toBe(key('2026-01-01', []))
})
