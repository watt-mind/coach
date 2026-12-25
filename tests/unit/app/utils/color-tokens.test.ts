import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { computed } from 'vue'
import tokens from '../../../../shared/colors/tokens.json'
import { colorTokensCss } from '../../../../shared/colors/css'
import { chartAlpha, chartColors, chartLineColor, setDarkChartColors } from '~/utils/chart-colors'
import { ZONE_COLORS } from '~/utils/zone-colors'

type Rgb = [number, number, number]

const rgb = (hex: string) =>
  [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255) as Rgb
const linear = (color: Rgb) =>
  color.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as Rgb
const times = (matrix: Rgb[], [r, g, b]: Rgb) =>
  matrix.map((row) => row[0] * r + row[1] * g + row[2] * b) as Rgb

const luminance = (color: Rgb) => times([[0.2126, 0.7152, 0.0722]], linear(color))[0]
const contrastOf = (a: Rgb, b: Rgb) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number]
  return (high + 0.05) / (low + 0.05)
}
const contrast = (a: string, b: string) => contrastOf(rgb(a), rgb(b))

/** `color` with this opacity on `surface`, as in `bg-sport-ride/15`. */
const tint = (color: string, surface: string, opacity: number) =>
  rgb(color).map((c, i) => c * opacity + rgb(surface)[i]! * (1 - opacity)) as Rgb

const oklab = (color: Rgb) =>
  times(
    [
      [0.2104542553, 0.793617785, -0.0040720468],
      [1.9779984951, -2.428592205, 0.4505937099],
      [0.0259040371, 0.0782717662, -0.808675766]
    ],
    times(
      [
        [0.4122214708, 0.5363325363, 0.0514459929],
        [0.2119034982, 0.6806995451, 0.1073969566],
        [0.0883024619, 0.2817188376, 0.6299787005]
      ],
      color
    ).map(Math.cbrt) as Rgb
  )

// Machado et al. 2009, complete colour blindness, on linear RGB.
const VISION: Record<string, Rgb[]> = {
  normal: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1]
  ],
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998]
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881]
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039]
  ]
}
const distance = (a: string, b: string, vision: string) => {
  const [x, y] = [a, b].map((hex) =>
    oklab(times(VISION[vision]!, linear(rgb(hex))).map((c) => Math.min(1, Math.max(0, c))) as Rgb)
  ) as [Rgb, Rgb]
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}

const failures = (pairs: Array<[name: string, ratio: number]>, least: number) =>
  pairs.filter(([, ratio]) => ratio < least).map(([name, ratio]) => `${name} ${ratio.toFixed(2)}`)

const { accented: menuAccented, ...menuSurfaces } = tokens.menu.surface

describe('colour tokens', () => {
  it('are written to tokens.css (run `pnpm colors` after a change)', () => {
    const file = join(__dirname, '../../../../app/assets/css/tokens.css')
    expect(readFileSync(file, 'utf8')).toBe(colorTokensCss())
  })

  it('has the same roles in light and dark mode', () => {
    const roles = (theme: object) =>
      Object.entries(theme).map(([group, values]) =>
        group === 'line' ? group : [group, Object.keys(values)]
      )
    expect(roles(tokens.dark)).toEqual(roles(tokens.light))
  })

  describe.each(['light', 'dark'] as const)('%s mode', (mode) => {
    const theme = tokens[mode]
    const { accented, ...surfaces } = theme.surface

    it('keeps text readable on every surface', () => {
      const pairs = Object.entries({ ...theme.text, ...theme.status }).flatMap(([role, color]) =>
        // `dimmed` is not for the accented surface: use `muted` there.
        Object.entries(role === 'dimmed' ? surfaces : { ...surfaces, accented }).map(
          ([surface, value]) =>
            [`${role} on ${surface}`, contrast(color, value)] as [string, number]
        )
      )
      expect(failures(pairs, 4.5)).toEqual([])
    })

    it('keeps marks, lines, fields and sport figures visible', () => {
      const { card, canvas } = theme.surface
      // Amber areas stand between darker neighbours or beside a label; its lines are darker.
      const areas = Object.entries(theme.data).filter(([name]) => name !== 'amber')
      const lines = Object.entries({ ...theme.data, ...theme.line })
      const pairs: Array<[string, number]> = [
        ...[...areas, ...lines].map(([n, v]) => [n, contrast(v, card)] as [string, number]),
        ['field on card', contrast(theme.border.control, card)],
        ['field on page', contrast(theme.border.control, canvas)],
        ...Object.entries(theme.sportGlyph).flatMap(([sport, glyph]) =>
          [card, theme.surface.muted].map((surface): [string, number] => [
            `${sport} on its tint`,
            contrastOf(
              rgb(glyph),
              tint(tokens.sport[sport as keyof typeof tokens.sport], surface, 0.15)
            )
          ])
        )
      ]
      expect(failures(pairs, 3)).toEqual([])
    })

    it.each([
      ['normal', 12],
      ['protanopia', 8],
      ['deuteranopia', 8],
      ['tritanopia', 8]
    ] as const)('keeps neighbouring zones apart (%s vision)', (vision, least) => {
      const zones = tokens.zones.map((name) => theme.data[name as keyof typeof theme.data])
      const pairs = zones
        .slice(1)
        .map((color, i): [string, number] => [
          `Z${i + 1} and Z${i + 2}`,
          distance(zones[i]!, color, vision)
        ])
      expect(failures(pairs, least)).toEqual([])
    })
  })

  it('keeps the menu, buttons and sport tiles readable', () => {
    const { inverted, dimmed, ...text } = tokens.menu.text
    const pairs = Object.entries(text).flatMap(([role, color]) =>
      Object.entries({ ...menuSurfaces, menuAccented }).map(
        ([surface, value]) => [`${role} on ${surface}`, contrast(color, value)] as [string, number]
      )
    )
    pairs.push(
      ...Object.values(menuSurfaces).map((s): [string, number] => ['dimmed', contrast(dimmed, s)]),
      ['bright button', contrast(inverted, tokens.menu.primary)],
      ['button', contrast('#ffffff', tokens.green[700])]
    )
    expect(failures(pairs, 4.5)).toEqual([])
    const tiles = Object.entries(tokens.sport).map(
      ([sport, color]) => [sport, contrast('#ffffff', color)] as [string, number]
    )
    expect(failures(tiles, 3)).toEqual([])
  })
})

describe('chart colours', () => {
  afterEach(() => setDarkChartColors(false))

  it('follow the colour mode', () => {
    const blue = computed(() => [chartColors.blue, ZONE_COLORS[1], chartAlpha('blue', 1)])
    expect(blue.value).toEqual([
      tokens.light.data.blue,
      tokens.light.data.blue,
      'rgba(76, 132, 212, 1)'
    ])
    expect(chartLineColor('amber')).toBe(tokens.light.line.amber)

    setDarkChartColors(true)
    expect(blue.value).toEqual([
      tokens.dark.data.blue,
      tokens.dark.data.blue,
      'rgba(122, 171, 238, 1)'
    ])
    expect(chartLineColor('amber')).toBe(tokens.dark.data.amber)
    expect(ZONE_COLORS).toHaveLength(8)
  })
})
