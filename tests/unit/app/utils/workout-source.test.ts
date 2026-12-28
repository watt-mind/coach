import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getWorkoutSourceLabel } from '../../../../app/utils/workout-source'

const texts = JSON.parse(readFileSync('app/i18n/hu/workout.json', 'utf8'))
// As Tolgee: the key itself when there is no text.
const t = (key: string) => texts[key] ?? key

describe('getWorkoutSourceLabel', () => {
  it.each([
    'strava',
    'intervals',
    'garmin',
    'wahoo',
    'polar',
    'whoop',
    'oura',
    'withings',
    'hevy',
    'liftosaur',
    'rouvy',
    'fit_file',
    'manual'
  ])('names %s without showing a key or the stored value', (source) => {
    const label = getWorkoutSourceLabel({ source }, t)
    expect(label).not.toContain('source_')
    expect(label).not.toBe(source)
  })

  it('translates a workout entered by hand, and reads as English without a translator', () => {
    expect(getWorkoutSourceLabel({ source: 'manual' }, t)).toBe(texts.source_manual)
    expect(getWorkoutSourceLabel({ source: 'manual' })).toBe('Manual')
  })

  it('writes an unknown source as words', () => {
    expect(getWorkoutSourceLabel({ source: 'new_service' }, t)).toBe('New service')
  })
})
