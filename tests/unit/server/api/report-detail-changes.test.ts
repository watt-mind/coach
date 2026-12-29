import { expect, it, vi } from 'vitest'
import { withRecordFigures } from '../../../../server/utils/report-records'
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', () => 'r')
vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'owner' })
}))

const workout = { id: 'w', type: 'Ride', durationSec: 3600, distanceMeters: 30_000, tss: 60 }
const day = { id: 'n', date: new Date('2026-11-01'), calories: 2000, protein: 120, carbs: null }

const open = async (changes: { workout?: object; day?: object }, analysisJson?: object) => {
  vi.stubGlobal('prisma', {
    report: {
      findFirst: async () => ({
        id: 'r',
        dateRangeStart: new Date('2026-10-26T07:00:00Z'),
        dateRangeEnd: new Date('2026-11-02T07:59:59.999Z'),
        analysisJson:
          analysisJson ??
          withRecordFigures({ title: 'Week' }, { workouts: [workout], nutrition: [day] }),
        workouts: [{ workout: { ...workout, ...changes.workout } }],
        nutrition: [{ nutrition: { ...day, ...changes.day } }]
      })
    },
    llmUsage: { findFirst: async () => null }
  })
  const { default: handler } = await import('../../../../server/api/reports/[id].get')
  return (handler as any)({})
}

it.each([{ averageHr: 145, maxHr: 182 }, { normalizedPower: 220 }, { elevationGain: 780 }])(
  'flags figures added by a recording after the summary sync: %o',
  async (recording) => {
    const snapshot = withRecordFigures({ title: 'Week' }, { workouts: [workout] })
    expect((await open({ workout: recording }, snapshot)).recordsChanged).toBe(true)

    const current = withRecordFigures(
      { title: 'Week' },
      { workouts: [{ ...workout, ...recording }] }
    )
    expect((await open({ workout: recording }, current)).recordsChanged).toBe(false)
    expect((await open({}, current)).recordsChanged).toBe(true)
  }
)

it('compares only the figures captured by older reports', async () => {
  const saved = { record_figures: { w: ['Ride', 3600, 30_000, null, 60] } }
  expect((await open({ workout: { averageHr: 145 } }, saved)).recordsChanged).toBe(false)
  expect((await open({ workout: { averageHr: 145, tss: 90 } }, saved)).recordsChanged).toBe(true)
})

it.each([
  { workout: { durationSec: 1800 } },
  { workout: { type: 'Run' } },
  { workout: { tss: 90 } },
  { workout: { isDuplicate: true } },
  { day: { calories: 2600 } },
  { day: { carbs: 250 } }
])('notes a record that has other figures than the report: %o', async (changes) => {
  expect((await open(changes)).recordsChanged).toBe(true)
})

it.each([
  // What each sync, analysis and fueling plan does to a record, corrected earlier or not
  {
    workout: { updatedAt: new Date(), manuallyEditedFields: ['durationSec'], source: 'manual' },
    day: { updatedAt: new Date() }
  },
  { workout: { durationSec: 3601, distanceMeters: 30_012.4 } }
])('stays quiet about a record that was only touched: %o', async (changes) => {
  expect((await open(changes)).recordsChanged).toBe(false)
})

it('cannot tell for a report without figures, and keeps the figures to itself', async () => {
  expect((await open({ workout: { tss: 90 } }, { title: 'Old' })).recordsChanged).toBe(false)
  expect((await open({})).analysisJson).toEqual({ title: 'Week' })
})

it.each([
  { workouts: [{ ...workout, id: 'deleted-workout' }] },
  { nutrition: [{ ...day, id: 'deleted-day' }] }
])('notes a deleted record even when its report link is gone: %o', async (removed) => {
  const analysis = withRecordFigures(
    { title: 'Week' },
    {
      workouts: [workout, ...(removed.workouts ?? [])],
      nutrition: [day, ...(removed.nutrition ?? [])]
    }
  )
  expect((await open({}, analysis)).recordsChanged).toBe(true)
})

it('flags a ride moved out of the report week, keeping Sunday night in Los Angeles', async () => {
  const analysis = withRecordFigures(
    { title: 'Week' },
    { workouts: [workout], timezone: 'America/Los_Angeles' }
  )
  const moved = (date: string) => open({ workout: { date: new Date(date) } }, analysis)
  expect((await moved('2026-11-02T07:50:00Z')).recordsChanged).toBe(false)
  expect((await moved('2026-11-02T08:00:00Z')).recordsChanged).toBe(true)
  expect((await moved('2026-10-26T06:55:00Z')).recordsChanged).toBe(true)
})
