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

  it.each([false, true])(
    'keeps both original targets with second ride linked = %s',
    (secondDone) => {
      const ride = (id: string) => ({
        id,
        source: 'planned',
        status: 'planned',
        plannedDuration: 3600,
        plannedTss: 60,
        plannedDistance: 30000
      })
      const done = (id: string) => ({
        source: 'completed',
        duration: 2700,
        tss: 40,
        linkedPlannedWorkout: { id, duration: 3600, tss: 60, distance: 30000 }
      })
      const activities = [
        done('a'),
        secondDone ? done('b') : ride('b'),
        { ...ride('a'), status: 'completed_plan' },
        { ...ride('c'), status: 'skipped' }
      ] as any
      expect(getWeekSummary([{ activities }])).toMatchObject({
        duration: secondDone ? 5400 : 2700,
        tss: secondDone ? 80 : 40,
        plannedDuration: secondDone ? 0 : 3600,
        targetDuration: 7200,
        targetTss: 120,
        targetDistance: 60000
      })
    }
  )
  it('counts a plan once across duplicate links and an open calendar row', () => {
    const linkedPlannedWorkout = { id: 'a', duration: 3600, tss: 60 }
    const completed = { source: 'completed', duration: 1200, tss: 20, linkedPlannedWorkout }
    const activities = [
      { id: 'a', source: 'planned', plannedDuration: 3600, plannedTss: 60 },
      completed,
      completed
    ] as any
    expect(getWeekSummary([{ activities }])).toMatchObject({
      targetDuration: 3600,
      targetTss: 60,
      plannedDuration: 0,
      duration: 2400
    })
  })
  it('leaves skipped workouts out of the planned load', () => {
    const planned = (status: string) => ({ source: 'planned', status, plannedTss: 50 })
    const activities = [planned('planned'), planned('missed'), planned('skipped')] as any

    expect(getWeekSummary([{ activities }]).plannedTss).toBe(100)
  })
})
