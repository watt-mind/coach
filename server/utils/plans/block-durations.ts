import type { UiLocale } from '../../../shared/ui-locale'

export interface BlockConfig {
  name: string
  type: string
  focus: string
  durationWeeks: number
}

/** The longest block that the timeline editor and the block endpoints accept. */
export const MAX_BLOCK_WEEKS = 12

/** Cuts blocks that are too long into parts of about the same length. */
function splitLongBlocks(blocks: BlockConfig[]): BlockConfig[] {
  return blocks.flatMap((block) => {
    const parts = Math.ceil(block.durationWeeks / MAX_BLOCK_WEEKS)
    if (parts <= 1) return [block]
    return Array.from({ length: parts }, (_, i) => ({
      ...block,
      name: `${block.name} (${i + 1}/${parts})`,
      durationWeeks: Math.floor((block.durationWeeks + i) / parts)
    }))
  })
}

const isTraining = (block: BlockConfig) => block.type === 'BASE' || block.type === 'BUILD'

/**
 * Makes the blocks last `totalWeeks` together, at least one week each. Weeks are added to the first
 * base or build block, and taken from the longest one, then from the other blocks. Returns null
 * when there are more blocks than weeks. Blocks that get too long are split.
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
  return splitLongBlocks(fitted)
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

/** In the place of the AI's rationale, when it gave no usable structure. */
const FALLBACK_DESCRIPTIONS: Record<UiLocale, string> = {
  en: 'The AI could not design this plan, so it follows a standard structure.',
  de: 'Die KI konnte diesen Plan nicht entwerfen, deshalb folgt er einem Standardaufbau.',
  es: 'La IA no ha podido diseñar este plan, así que sigue una estructura estándar.',
  fr: 'L’IA n’a pas pu concevoir ce plan, il suit donc une structure standard.',
  hu: 'A mesterséges intelligencia nem tudta megtervezni ezt a tervet, ezért szokásos felépítést követ.',
  it: 'L’IA non è riuscita a progettare questo piano, che segue quindi una struttura standard.',
  ja: 'AIがこのプランを設計できなかったため、標準的な構成になっています。',
  nl: 'De AI kon dit plan niet ontwerpen, daarom volgt het een standaardopbouw.',
  ru: 'ИИ не смог составить этот план, поэтому он построен по стандартной схеме.',
  zh: 'AI 未能设计此计划，因此采用标准结构。'
}

export const fallbackDescription = (locale: UiLocale) => FALLBACK_DESCRIPTIONS[locale]

/**
 * Base, build and a two-week taper, for a plan of at least four weeks. An athlete who is ready to
 * build or to peak gets no base phase.
 */
export function linearBlocks(
  totalWeeks: number,
  locale: UiLocale = 'en',
  startingPhase: 'BASE' | 'BUILD' | 'PEAK' = 'BASE'
): BlockConfig[] {
  const taper = 2
  const training = totalWeeks - taper
  const base = startingPhase === 'BASE' ? Math.floor(training * 0.6) : 0
  const [baseName, buildName, peakName] = BLOCK_NAMES[locale]
  const baseBlock = { name: baseName, type: 'BASE', focus: 'SWEET_SPOT', durationWeeks: base }
  return splitLongBlocks([
    ...(base > 0 ? [baseBlock] : []),
    { name: buildName, type: 'BUILD', focus: 'THRESHOLD', durationWeeks: training - base },
    { name: peakName, type: 'PEAK', focus: 'RACE_SPECIFIC', durationWeeks: taper }
  ])
}
