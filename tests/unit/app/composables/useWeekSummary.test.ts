import { describe, expect, it } from 'vitest'
import { getWeekSummary } from '../../../../app/composables/useWeekSummary'

describe('getWeekSummary', () => {
  it('counts the same load as the fitness chart for workouts without TSS', () => {
    const completed = (loads: object) => ({ source: 'completed', ...loads })
    const activities = [
      completed({ tss: 50, hrLoad: 90 }),
      completed({ tss: null, trainingLoad: 40, trimp: 90 }),
      completed({ tss: null, hrLoad: 30, trimp: 90 }),
      completed({ tss: null, trimp: 20 })
    ] as any

    expect(getWeekSummary([{ activities }]).tss).toBe(140)
  })
})
