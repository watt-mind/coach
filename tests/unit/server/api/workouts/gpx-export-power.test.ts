import { setResponseHeader } from 'h3'
import { expect, it, vi } from 'vitest'
import { attachStreamToWorkout } from '../../../../../server/utils/repositories/workoutStreamRepository'
import handler from '../../../../../server/api/workouts/[id]/export/gpx.get'

const mocks = vi.hoisted(() => ({ streams: {} as Record<string, unknown>, title: 'Trail' }))

vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  getRouterParam: () => 'w-1',
  setResponseHeader: vi.fn()
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { email: 'me@example.com' } })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findFirst: async () => ({
        id: 'w-1',
        title: mocks.title,
        date: new Date('2026-07-01T08:00:00Z')
      })
    }
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout: object) => ({ ...workout, streams: mocks.streams }))
}))

it('adds only elevation and recording metadata to the GPS and sensor baseline', async () => {
  mocks.streams = {
    time: [0],
    latlng: [[48, 19]],
    altitude: [43],
    extrasMeta: { recordsStart: '2026-07-01T08:01:00Z' }
  }
  const gpx = await (handler as any)({})
  expect(gpx).toContain('<ele>43</ele>')
  expect(gpx).toContain('<time>2026-07-01T08:01:00.000Z</time>')
  expect(attachStreamToWorkout).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'w-1' }), {
    fields: ['altitude', 'extrasMeta']
  })
})

it('leaves out the power of a meter that was off, and keeps recorded zeros', async () => {
  mocks.streams = {
    time: [0, 10, 20, 740, 750],
    latlng: [0, 1, 2, 3, 4].map((i) => [47 + i / 1000, 19]),
    watts: [250, 0, 0, 0, 250],
    extrasMeta: { powerReadings: { gaps: [[20, 740]] } }
  }
  const gpx: string = await (handler as any)({})
  expect(gpx.match(/<trkpt /g)).toHaveLength(5)
  expect(gpx.match(/<power>\d+<\/power>/g)).toEqual([
    '<power>250</power>',
    '<power>0</power>',
    '<power>250</power>'
  ])
})

it('keeps the Japanese workout name in the GPX download', async () => {
  mocks.title = '丘'
  mocks.streams = {
    time: [0, 10],
    latlng: [
      [-36.84, 174.76],
      [-36.83, 174.75]
    ]
  }
  await (handler as any)({})
  expect(setResponseHeader).toHaveBeenCalledWith(
    expect.anything(),
    'Content-Disposition',
    'attachment; filename="__w-1.gpx"; filename*=UTF-8\'\'%E4%B8%98_w-1.gpx'
  )
})
