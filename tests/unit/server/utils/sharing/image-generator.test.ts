import { describe, expect, it } from 'vitest'
import {
  imageGenerator,
  normalizeWorkoutImageRatio,
  normalizeWorkoutImageStyle,
  normalizeWorkoutImageVariant,
  selectWorkoutImageTemplate
} from '../../../../../server/utils/sharing/image-generator'

const baseWorkout = {
  title: 'Morning Ride',
  type: 'Ride',
  date: new Date('2026-03-08T08:00:00Z'),
  durationSec: 3600,
  distanceMeters: 25000,
  averageHr: 145,
  averageWatts: 210,
  averageSpeed: 7
}

it('lets other requests go on while an image is drawn', async () => {
  let served = false
  setImmediate(() => (served = true))
  const image = await imageGenerator.generateWorkoutImage(baseWorkout, { ratio: 'square' })
  expect(served).toBe(true)
  expect(image.subarray(1, 4).toString()).toBe('PNG')
}, 60_000)

describe('workout image template selection', () => {
  it('uses corrected distance for image pace', () => {
    expect(
      imageGenerator.prepareImageData({ ...baseWorkout, type: 'Run', distanceMeters: 10000 })
        .stat1Value
    ).toBe('6:00')
  })
  it('uses the map template when route coordinates exist', () => {
    const template = selectWorkoutImageTemplate({
      ...baseWorkout,
      streams: {
        latlng: [
          [47.5, 19.04],
          [47.5005, 19.041],
          [47.501, 19.042]
        ]
      }
    })

    expect(template).toBe('activity-map')
  })

  it('falls back to the stat card template when route coordinates are missing', () => {
    const template = selectWorkoutImageTemplate({
      ...baseWorkout,
      streams: null
    })

    expect(template).toBe('activity-modern')
  })

  it('credits Garmin next to the activity type', () => {
    const data = imageGenerator.prepareImageData({
      ...baseWorkout,
      source: 'strava',
      deviceName: 'Garmin Edge 840'
    })
    expect(data.subtitle).toBe('Ride · Garmin Edge 840')
    expect(imageGenerator.prepareImageData(baseWorkout).subtitle).toBe('Ride')
  })

  it('normalizes unsupported image variants to default', () => {
    expect(normalizeWorkoutImageVariant('transparent')).toBe('transparent')
    expect(normalizeWorkoutImageVariant('flat')).toBe('flat')
    expect(normalizeWorkoutImageVariant('unknown')).toBe('default')
    expect(normalizeWorkoutImageVariant()).toBe('default')
  })

  it('normalizes image styles and falls back to map', () => {
    expect(normalizeWorkoutImageStyle('poster')).toBe('poster')
    expect(normalizeWorkoutImageStyle('crest')).toBe('crest')
    expect(normalizeWorkoutImageStyle('pulse')).toBe('pulse')
    expect(normalizeWorkoutImageStyle('unknown')).toBe('map')
    expect(normalizeWorkoutImageStyle()).toBe('map')
  })

  it('normalizes image ratios and falls back to story', () => {
    expect(normalizeWorkoutImageRatio('story')).toBe('story')
    expect(normalizeWorkoutImageRatio('square')).toBe('square')
    expect(normalizeWorkoutImageRatio('post')).toBe('post')
    expect(normalizeWorkoutImageRatio('unknown')).toBe('story')
    expect(normalizeWorkoutImageRatio()).toBe('story')
  })

  it('shrinks and splits long text to fit the card', () => {
    const data = imageGenerator.prepareImageData({
      ...baseWorkout,
      title: 'Extremely Long Endurance Session With Repeats And Threshold Finish',
      distanceMeters: 123400
    })

    expect(data.titleLine1.length).toBeGreaterThan(0)
    expect(data.titleLine2.length).toBeGreaterThan(0)
    expect(Number(data.titleFontSizeMap)).toBeLessThan(72)
    expect(Number(data.heroFontSizeModern)).toBeLessThan(180)
  })

  it('scales typography down for square layouts', () => {
    const story = imageGenerator.prepareImageData(baseWorkout, 'story')
    const square = imageGenerator.prepareImageData(baseWorkout, 'square')

    expect(Number(square.titleFontSizeMap)).toBeLessThan(Number(story.titleFontSizeMap))
    expect(Number(square.heroFontSizeModern)).toBeLessThan(Number(story.heroFontSizeModern))
  })
})

describe('workout image statistics', () => {
  it('shows the pace of the distance and duration, as the workout pages do', () => {
    const run = { ...baseWorkout, type: 'Run', distanceMeters: 5000, durationSec: 1800 }
    expect(imageGenerator.prepareImageData({ ...run, averageSpeed: 4 }).stat1Value).toBe('6:00')
  })

  it.each([
    ['Rowing', '3:00', '/500 M'],
    ['Swim', '0:36', '/100 M'],
    ['Run', '6:00', '/KM']
  ])('shows the unit of the pace of a %s', (type, pace, unit) => {
    const workout = { ...baseWorkout, type, distanceMeters: 5000, durationSec: 1800 }
    expect(imageGenerator.prepareImageData(workout)).toMatchObject({
      stat1Value: pace,
      stat1Unit: unit
    })
  })

  it('shows no number for an unknown distance', () => {
    const data = imageGenerator.prepareImageData({ ...baseWorkout, distanceMeters: null })
    expect(data.heroValue).toBe('--')
  })
})
