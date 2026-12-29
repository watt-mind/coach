import { describe, expect, it } from 'vitest'
import { fitBlocksToWeeks, linearBlocks } from '../../../../../server/utils/plans/block-durations'

const blocks = (...durations: Array<[type: string, durationWeeks: number]>) =>
  durations.map(([type, durationWeeks]) => ({ name: type, type, focus: 'X', durationWeeks }))
const weeks = (fitted: ReturnType<typeof fitBlocksToWeeks>) => fitted?.map((b) => b.durationWeeks)

describe('fitBlocksToWeeks', () => {
  it.each([
    ['too long', blocks(['BASE', 2], ['BUILD', 3], ['PEAK', 2]), 4, [1, 1, 2]],
    ['far too long', blocks(['BASE', 2], ['BUILD', 3], ['PEAK', 2]), 3, [1, 1, 1]],
    ['too short', blocks(['PREP', 1], ['BUILD', 3], ['PEAK', 2]), 8, [1, 5, 2]],
    ['of no length', blocks(['BASE', 0], ['PEAK', -2]), 4, [3, 1]]
  ])('makes a structure that is %s fill the plan', (_name, config, total, expected) => {
    expect(weeks(fitBlocksToWeeks(config, total))).toEqual(expected)
  })

  it('refuses a structure with more blocks than weeks, and an empty one', () => {
    expect(
      fitBlocksToWeeks(blocks(['BASE', 1], ['BUILD', 1], ['PEAK', 1], ['RACE', 1], ['BASE', 1]), 4)
    ).toBeNull()
    expect(fitBlocksToWeeks([], 4)).toBeNull()
  })
})

it('names the blocks in the language of the athlete', () => {
  expect(linearBlocks(8, 'de').map((block) => block.name)).toEqual([
    'Grundlagenphase',
    'Aufbauphase',
    'Peak und Tapering'
  ])
})

it('fills every plan length with the simple structure', () => {
  for (let total = 4; total <= 52; total++) {
    const durations = weeks(linearBlocks(total))!
    expect(Math.min(...durations)).toBeGreaterThan(0)
    expect(durations.reduce((sum, n) => sum + n, 0)).toBe(total)
  }
})

it.each(['BUILD', 'PEAK'] as const)('gives a %s start no base phase', (phase) => {
  expect(linearBlocks(12, 'en', phase).map((b) => [b.type, b.durationWeeks])).toEqual([
    ['BUILD', 10],
    ['PEAK', 2]
  ])
})

it('makes no block longer than the timeline editor allows (CW-1516)', () => {
  for (let total = 4; total <= 104; total++) {
    const durations = weeks(linearBlocks(total))!
    expect(Math.max(...durations)).toBeLessThanOrEqual(12)
    expect(durations.reduce((sum, n) => sum + n, 0)).toBe(total)
  }
  expect(
    fitBlocksToWeeks(blocks(['BASE', 4], ['PEAK', 2]), 27)!.map((b) => [b.name, b.durationWeeks])
  ).toEqual([
    ['BASE (1/3)', 8],
    ['BASE (2/3)', 8],
    ['BASE (3/3)', 9],
    ['PEAK', 2]
  ])
})
