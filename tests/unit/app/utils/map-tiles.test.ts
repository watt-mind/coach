import { describe, expect, it } from 'vitest'
import { mapTileUrl } from '../../../../app/utils/map-tiles'

describe('mapTileUrl', () => {
  it('adds the encoded CARTO key', () => {
    expect(mapTileUrl(false, 'a&b')).toBe(
      'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=a%26b'
    )
  })

  it('uses dark tiles and leaves the key out when none is set', () => {
    expect(mapTileUrl(true, '')).toBe(
      'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
    )
  })
})
