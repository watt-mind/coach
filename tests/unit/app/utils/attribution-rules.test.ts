import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatGarminDevice, getAttributionRule } from '../../../../app/utils/attribution-rules'

describe('data source attribution', () => {
  it('credits Garmin with the device model, and with "Garmin" when the model is unknown', () => {
    expect(formatGarminDevice('Edge 840')).toBe('Garmin Edge 840')
    expect(formatGarminDevice('Garmin Edge 840')).toBe('Garmin Edge 840')
    expect(formatGarminDevice(' ')).toBe('Garmin')
    expect(getAttributionRule('garmin')?.textFormat()).toBe('Garmin')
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
