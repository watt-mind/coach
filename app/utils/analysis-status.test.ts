import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { ANALYSIS_SECTION_STATUSES } from '../../server/utils/services/workout-analysis-prompt'
import {
  ANALYSIS_STATUS_CLASSES,
  getAnalysisStatusClass,
  ANALYSIS_STATUS_COLORS,
  ANALYSIS_STATUS_FALLBACK_COLOR,
  getAnalysisStatusColor
} from './analysis-status'

/**
 * CW-424 regression coverage.
 *
 * Four surfaces used to carry their own status->colour table, so the same analysis
 * rendered amber on the report page and red on the workout page. These tests pin the
 * one shared table, and -- crucially -- pin the *legacy* vocabulary too: analyses
 * written before CW-403 still sit in `aiAnalysisJson` and are never rewritten, so
 * dropping legacy handling would quietly turn correctly-stored old analyses grey.
 */
describe('getAnalysisStatusColor', () => {
  it('colours the current vocabulary along one warm severity ramp', () => {
    expect(getAnalysisStatusColor('excellent')).toBe('success')
    expect(getAnalysisStatusColor('good')).toBe('success')
    expect(getAnalysisStatusColor('moderate')).toBe('warning')
    expect(getAnalysisStatusColor('needs_improvement')).toBe('warning')
    expect(getAnalysisStatusColor('poor')).toBe('error')
  })

  it('keeps red for the worst tier only, so it stays meaningful', () => {
    const red = Object.entries(ANALYSIS_STATUS_COLORS)
      .filter(([, color]) => color === 'error')
      .map(([status]) => status)

    expect(red).toContain('poor')
    expect(red).not.toContain('needs_improvement')
    expect(red).not.toContain('needs_attention')
  })

  it('still colours the retired pre-CW-403 vocabulary', () => {
    // `fair` and `needs_attention` are the legacy equivalents of `moderate` and
    // `needs_improvement`; `info` marked a non-severity, informational section.
    expect(getAnalysisStatusColor('fair')).toBe('warning')
    expect(getAnalysisStatusColor('needs_attention')).toBe('warning')
    expect(getAnalysisStatusColor('info')).toBe('info')
  })

  it('preserves the defensive aliases the per-page mappers carried', () => {
    expect(getAnalysisStatusColor('failing')).toBe('error')
    expect(getAnalysisStatusColor('bad')).toBe('error')
  })

  it('is case- and whitespace-insensitive', () => {
    expect(getAnalysisStatusColor('NEEDS_IMPROVEMENT')).toBe('warning')
    expect(getAnalysisStatusColor('  Excellent  ')).toBe('success')
    expect(getAnalysisStatusColor('Poor')).toBe('error')
  })

  it('falls back to neutral for missing or unrecognised statuses', () => {
    expect(getAnalysisStatusColor(undefined)).toBe(ANALYSIS_STATUS_FALLBACK_COLOR)
    expect(getAnalysisStatusColor(null)).toBe(ANALYSIS_STATUS_FALLBACK_COLOR)
    expect(getAnalysisStatusColor('')).toBe(ANALYSIS_STATUS_FALLBACK_COLOR)
    expect(getAnalysisStatusColor('   ')).toBe(ANALYSIS_STATUS_FALLBACK_COLOR)
    expect(getAnalysisStatusColor('sideways')).toBe(ANALYSIS_STATUS_FALLBACK_COLOR)
  })
})

/**
 * The mapping must not silently fall behind the schema: if someone adds a status to
 * `ANALYSIS_SECTION_STATUSES` without colouring it, it would render grey on every
 * surface and this test fails instead.
 */
describe('coverage of the schema vocabulary', () => {
  it('colours every status the analysis schema can emit', () => {
    for (const status of ANALYSIS_SECTION_STATUSES) {
      expect(
        getAnalysisStatusColor(status),
        `${status} is in ANALYSIS_SECTION_STATUSES but has no colour`
      ).not.toBe(ANALYSIS_STATUS_FALLBACK_COLOR)
    }
  })

  it('never maps a schema status to the informational blue token', () => {
    // Blue is reserved for the legacy, non-severity `info` status.
    for (const status of ANALYSIS_SECTION_STATUSES) {
      expect(getAnalysisStatusColor(status)).not.toBe('info')
    }
  })
})

/** CW-443: small status text stays readable, measured from the real theme values. */
describe('analysis status theme pairs', () => {
  it('uses the shared pairs for every alias and the fallback', () => {
    for (const [status, token] of Object.entries(ANALYSIS_STATUS_COLORS)) {
      expect(getAnalysisStatusClass(`  ${status.toUpperCase()}  `)).toBe(
        ANALYSIS_STATUS_CLASSES[token]
      )
    }
    for (const status of [undefined, null, '', 'unknown']) {
      expect(getAnalysisStatusClass(status)).toBe(ANALYSIS_STATUS_CLASSES.neutral)
    }
  })

  type Rgb = [number, number, number]
  const require = createRequire(import.meta.url)
  const tailwind = readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8')
  const main = readFileSync(new URL('../assets/css/main.css', import.meta.url), 'utf8')
  const block = (start: string) => main.slice(main.indexOf(start)).split('\n}')[0]!
  const tokens = { light: block('\n:root {'), dark: block('\n.dark {') }

  function parse(value: string): Rgb {
    if (value === 'white') return [1, 1, 1]
    const hex = value.match(/^#([0-9a-f]{6})$/i)?.[1]
    if (hex) return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as Rgb
    const name = value.match(/^var\(--(?:ui-)?color-(.+)\)$/)?.[1]?.replace('neutral-', 'zinc-')
    if (name) {
      const found = `${main}\n${tailwind}`.match(new RegExp(`--color-${name}: ([^;]+);`))
      if (found) return parse(found[1]!)
    }
    const oklch = value.match(/^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/)
    if (!oklch) throw new Error(`Cannot read the colour ${value}`)
    const lightness = Number(oklch[1]) / 100
    const hue = (Number(oklch[3]) * Math.PI) / 180
    const a = Number(oklch[2]) * Math.cos(hue)
    const b = Number(oklch[2]) * Math.sin(hue)
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
    ].map((linear) => {
      const value = Math.max(0, Math.min(1, linear))
      return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055
    }) as Rgb
  }

  const token = (mode: 'light' | 'dark', name: string) => {
    const found = tokens[mode].match(new RegExp(`--ui-${name}: ([^;]+);`))
    if (!found) throw new Error(`main.css sets no --ui-${name} for ${mode} mode`)
    return parse(found[1]!)
  }
  const luminance = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const contrast = (one: Rgb, two: Rgb) => {
    const [low, high] = [luminance(one), luminance(two)].sort((x, y) => x - y)
    return (high! + 0.05) / (low! + 0.05)
  }

  const cards = { light: parse('white'), dark: parse('var(--ui-color-neutral-900)') }
  for (const mode of ['light', 'dark'] as const) {
    for (const [status, classes] of Object.entries(ANALYSIS_STATUS_CLASSES)) {
      it(`${status} clears AA for small text in ${mode} mode`, () => {
        const text = classes.match(/text-([\w-]+)/)![1]!
        const [, surface, tint] = classes.match(/bg-(\w+)(?:\/(\d+))?/)!
        const foreground = token(mode, text === 'default' ? 'text' : text)
        const share = tint ? Number(tint) / 100 : 1
        const over = token(mode, tint ? surface! : `bg-${surface}`)
        const background = cards[mode].map((c, i) => c * (1 - share) + over[i]! * share) as Rgb
        expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
})
