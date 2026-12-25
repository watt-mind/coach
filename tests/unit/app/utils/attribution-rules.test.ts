import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatGarminDevice, getGarminCredit } from '../../../../shared/garmin'
import { getAttributionRule } from '../../../../app/utils/attribution-rules'
import { getWorkoutCredit } from '../../../../app/utils/workout-source'

describe('data source attribution', () => {
  it('credits Garmin with the device model, and with "Garmin" when the model is unknown', () => {
    expect(formatGarminDevice('Edge 840')).toBe('Garmin Edge 840')
    expect(formatGarminDevice('Garmin Edge 840')).toBe('Garmin Edge 840')
    expect(formatGarminDevice(' ')).toBe('Garmin')
    expect(getAttributionRule('garmin')?.textFormat()).toBe('Garmin')
  })

  it('names Garmin when its data came through another service', () => {
    const viaStrava = { source: 'strava', deviceName: 'Garmin Forerunner 965' }
    expect(getGarminCredit(viaStrava)).toBe('Garmin Forerunner 965')
    expect(getWorkoutCredit(viaStrava)).toBe('Strava · Garmin Forerunner 965')
    expect(getWorkoutCredit({ source: 'garmin', deviceName: 'Edge 840' })).toBe('Garmin Edge 840')
    expect(getGarminCredit({ source: 'wahoo', deviceName: 'ELEMNT BOLT' })).toBeNull()
  })

  it('shows the black Strava logo on light and the white one on dark', () => {
    const strava = getAttributionRule('strava')
    expect(strava?.logoLight).toContain('black')
    expect(strava?.logoDark).not.toContain('black')
  })

  it('never fades or recolors a source logo, which the Strava and Garmin brand rules forbid', () => {
    const offenders = readdirSync('app', { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.vue'))
      .filter((file) => {
        const source = readFileSync(join('app', file), 'utf8')
        const tags = source.match(/(<div[^>]*>\s*)?<UiDataAttribution[^>]*>/g) ?? []
        return tags.some((tag) => /grayscale|opacity-/.test(tag))
      })
    expect(offenders).toEqual([])
  })
})
