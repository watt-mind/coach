import type { UiLocale } from '../../../shared/ui-locale'

export interface BlockConfig {
  name: string
  type: string
  focus: string
  durationWeeks: number
}

const isTraining = (block: BlockConfig) => block.type === 'BASE' || block.type === 'BUILD'

/**
 * Makes the blocks last `totalWeeks` together, at least one week each. Weeks are added to the first
 * base or build block, and taken from the longest one, then from the other blocks. Returns null
 * when there are more blocks than weeks.
 */
export function fitBlocksToWeeks(blocks: BlockConfig[], totalWeeks: number): BlockConfig[] | null {
  if (blocks.length === 0 || blocks.length > totalWeeks) return null

  const fitted = blocks.map((block) => ({
    ...block,
    durationWeeks: Math.max(1, Math.round(Number(block.durationWeeks)) || 1)
  }))
  const missing = totalWeeks - fitted.reduce((sum, block) => sum + block.durationWeeks, 0)
  if (missing > 0) (fitted.find(isTraining) ?? fitted[0]!).durationWeeks += missing

  for (let excess = -missing; excess > 0; excess--) {
    const reducible = fitted.filter((block) => block.durationWeeks > 1)
    const training = reducible.filter(isTraining)
    const [longest] = (training.length > 0 ? training : reducible).sort(
      (a, b) => b.durationWeeks - a.durationWeeks
    )
    longest!.durationWeeks--
  }
  return fitted
}

/** Stored as text in the plan, so they are written in the language of the athlete. */
const BLOCK_NAMES: Record<UiLocale, [base: string, build: string, peak: string]> = {
  en: ['Base Phase', 'Build Phase', 'Peak & Taper'],
  de: ['Grundlagenphase', 'Aufbauphase', 'Peak und Tapering'],
  es: ['Fase de base', 'Fase de construcción', 'Pico y puesta a punto'],
  fr: ['Phase de base', 'Phase de développement', 'Pic et affûtage'],
  hu: ['Alapozó szakasz', 'Építő szakasz', 'Csúcs és formaidőzítés'],
  it: ['Fase di base', 'Fase di costruzione', 'Picco e tapering'],
  ja: ['ベース期', 'ビルド期', 'ピークとテーパー'],
  nl: ['Basisfase', 'Opbouwfase', 'Piek en taper'],
  ru: ['Базовый период', 'Период развития', 'Пик и подводка'],
  zh: ['基础期', '强化期', '巅峰与减量期']
}

/** Base, build and a two-week taper, for a plan of at least four weeks. */
export function linearBlocks(totalWeeks: number, locale: UiLocale = 'en'): BlockConfig[] {
  const taper = 2
  const training = totalWeeks - taper
  const base = Math.floor(training * 0.6)
  const [baseName, buildName, peakName] = BLOCK_NAMES[locale]
  return [
    { name: baseName, type: 'BASE', focus: 'SWEET_SPOT', durationWeeks: base },
    { name: buildName, type: 'BUILD', focus: 'THRESHOLD', durationWeeks: training - base },
    { name: peakName, type: 'PEAK', focus: 'RACE_SPECIFIC', durationWeeks: taper }
  ]
}
