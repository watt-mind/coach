import { describe, expect, it } from 'vitest'
import { getWeekSummary, isWeekAhead } from '../../../../app/composables/useWeekSummary'

describe('getWeekSummary', () => {
  it('adds up TSS, training load and heart rate load, but no TRIMP', () => {
    const completed = (loads: object) => ({ source: 'completed', ...loads })
    const activities = [
      completed({ tss: 50, hrLoad: 90 }),
      completed({ tss: null, trainingLoad: 40, trimp: 90 }),
      completed({ tss: null, hrLoad: 30, trimp: 90 }),
      completed({ tss: null, trimp: 20 })
    ] as any

    expect(getWeekSummary([{ activities }]).tss).toBe(120)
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
  it('keeps a Sunday target on Sunday when the ride was logged on Monday', () => {
    const ride = {
      id: 'done',
      source: 'completed',
      duration: 1800,
      tss: 40,
      linkedPlannedWorkout: {
        id: 'plan',
        date: '2026-03-29T00:00:00.000Z',
        duration: 3600,
        tss: 60,
        distance: 25000
      }
    } as const
    const loaded = [ride, { ...ride, id: 'second' }] as any
    const sunday = getWeekSummary([{ date: new Date('2026-03-29'), activities: [] }], loaded)
    const monday = getWeekSummary([{ date: new Date('2026-03-30'), activities: loaded }], loaded)
    expect.soft(sunday).toMatchObject({
      duration: 0,
      targetDuration: 3600,
      targetTss: 60,
      targetDistance: 25000,
      plannedDuration: 0
    })
    expect(monday).toMatchObject({
      duration: 3600,
      tss: 80,
      targetDuration: 0,
      targetTss: 0,
      targetDistance: 0
    })
  })
  it('names the sessions marked done without a recording', () => {
    const session = { source: 'planned', status: 'completed_plan', plannedDuration: 3600 }
    const activities = [
      { ...session, id: 'gym', type: 'WeightTraining' },
      { ...session, id: 'rest', type: 'Rest', plannedDuration: 0 },
      { ...session, id: 'moved', type: 'Run', isDoneElsewhere: true }
    ] as any
    const summary = getWeekSummary([{ activities }])
    expect(summary.duration).toBe(3600)
    expect(summary.markedDone.map(({ id }) => id)).toEqual(['gym'])
  })
  it('counts only the target of a plan whose activity lies outside the loaded days', () => {
    const activities = [
      {
        id: 'p',
        source: 'planned',
        status: 'completed_plan',
        isDoneElsewhere: true,
        plannedDuration: 3600,
        plannedTss: 60,
        plannedDistance: 25000
      }
    ] as any
    expect(getWeekSummary([{ activities }])).toMatchObject({
      targetDuration: 3600,
      targetTss: 60,
      targetDistance: 25000,
      plannedDuration: 0,
      duration: 0,
      tss: 0,
      distance: 0
    })
  })
  it('counts a plan that was marked done as planned and as done', () => {
    const activities = [
      {
        id: 'p',
        source: 'planned',
        status: 'completed_plan',
        plannedDuration: 3600,
        plannedTss: 60,
        plannedDistance: 25000
      }
    ] as any
    expect(getWeekSummary([{ activities }])).toMatchObject({
      targetDuration: 3600,
      targetTss: 60,
      targetDistance: 25000,
      plannedDuration: 0,
      plannedTss: 0,
      plannedDistance: 0,
      duration: 3600,
      tss: 60,
      distance: 25000,
      hasCompleted: true
    })
  })
  it.each([
    [1800, 0],
    [0, 30],
    [0, 0]
  ])('uses actual duration %i and load %i together once an activity is logged', (duration, tss) => {
    const activities = [
      { source: 'completed', duration, tss },
      { id: 'p', source: 'planned', status: 'planned', plannedDuration: 3600, plannedTss: 90 }
    ] as any
    expect(getWeekSummary([{ activities }])).toMatchObject({ hasCompleted: true, duration, tss })
    expect(getWeekSummary([{ activities: activities.slice(1) }])).toMatchObject({
      hasCompleted: false,
      targetDuration: 3600,
      targetTss: 90
    })
  })
  it('leaves skipped workouts out of the planned load', () => {
    const planned = (status: string) => ({ source: 'planned', status, plannedTss: 50 })
    const activities = [planned('planned'), planned('missed'), planned('skipped')] as any

    expect(getWeekSummary([{ activities }]).plannedTss).toBe(100)
  })
})

it('does not add the recording to a week containing only its scheduled day', () => {
  const plan = {
    source: 'planned',
    type: 'Ride',
    status: 'completed_plan',
    isDoneElsewhere: true,
    plannedDuration: 3600,
    plannedTss: 60
  }
  expect(getWeekSummary([{ activities: [plan] as any }])).toMatchObject({
    tss: 0,
    duration: 0,
    targetTss: 60,
    targetDuration: 3600
  })
})

describe('isWeekAhead (CW-1455)', () => {
  const activities = [
    { source: 'planned', type: 'Run', plannedDuration: 3600, plannedTss: 60 }
  ] as any[]

  it('does not take a missed past week for one still to come', () => {
    const summary = getWeekSummary([{ activities }])
    expect(summary).toMatchObject({ hasCompleted: false, duration: 0, tss: 0, targetTss: 60 })
    expect(isWeekAhead(summary, false)).toBe(true)
    expect(isWeekAhead(summary, true)).toBe(false)
  })
})

it('takes the fitness of the latest recording of a day, listed newest first', () => {
  const ride = (hour: string, ctl: number, atl: number) => ({
    source: 'completed',
    date: `2026-12-27T${hour}:00:00.000Z`,
    ctl,
    atl
  })
  const summary = getWeekSummary([{ activities: [ride('18', 55, 60), ride('07', 50, 40)] }] as any)

  expect(summary).toMatchObject({ ctl: 55, atl: 60, tsb: -5 })
})
