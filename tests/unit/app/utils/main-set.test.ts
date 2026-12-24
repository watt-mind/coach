import { describe, expect, it } from 'vitest'
import { findMainSet } from '../../../../app/utils/main-set'

const step = (minutes: number, intensity: number) => ({ seconds: minutes * 60, intensity })
const find = (steps: ReturnType<typeof step>[]) => findMainSet(steps, (value) => value)

describe('findMainSet', () => {
  it('finds the repeated hardest step and the rest between', () => {
    const steps = [step(15, 0.5), step(8, 1), step(4, 0.5), step(8, 1), step(4, 0.5), step(8, 1)]
    expect(find(steps)).toEqual({ count: 3, work: step(8, 1), rest: step(4, 0.5) })
  })

  it('leaves the rest out when the breaks differ', () => {
    const steps = [step(8, 1), step(4, 0.5), step(8, 1), step(6, 0.5), step(8, 1)]
    expect(find(steps)).toEqual({ count: 3, work: step(8, 1), rest: null })
  })

  it.each([
    ['a steady workout', [step(10, 0.5), step(60, 0.7), step(10, 0.5)]],
    ['efforts of different length', [step(8, 1), step(4, 0.5), step(5, 1)]],
    ['no targets', [step(10, 0), step(10, 0)]],
    ['no steps', []]
  ])('returns null for %s', (_case, steps) => {
    expect(find(steps)).toBeNull()
  })
})
