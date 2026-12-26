/**
 * The first block, in the given order, with a day on or after `today` (the athlete's local day).
 * A plan can start in the past. Falls back to the first block.
 */
export function findFirstOpenBlockIndex(
  blocks: Array<{ startDate: Date; durationWeeks: number }>,
  today: Date
): number {
  const index = blocks.findIndex((block) => {
    const end = new Date(block.startDate)
    end.setUTCDate(end.getUTCDate() + block.durationWeeks * 7)
    return end > today
  })
  return Math.max(0, index)
}
