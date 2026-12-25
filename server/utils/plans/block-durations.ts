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

/** Base, build and a two-week taper, for a plan of at least four weeks. */
export function linearBlocks(totalWeeks: number): BlockConfig[] {
  const taper = 2
  const training = totalWeeks - taper
  const base = Math.floor(training * 0.6)
  return [
    { name: 'Base Phase', type: 'BASE', focus: 'SWEET_SPOT', durationWeeks: base },
    { name: 'Build Phase', type: 'BUILD', focus: 'THRESHOLD', durationWeeks: training - base },
    { name: 'Peak & Taper', type: 'PEAK', focus: 'RACE_SPECIFIC', durationWeeks: taper }
  ]
}
