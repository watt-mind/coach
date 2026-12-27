import { expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/workouts/[id]/export/gpx.get'

const mocks = vi.hoisted(() => ({ streams: {} as Record<string, unknown> }))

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
      findFirst: async () => ({ id: 'w-1', title: 'Trail', date: new Date('2026-07-01T08:00:00Z') })
    }
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: async (workout: object) => ({ ...workout, streams: mocks.streams })
}))

it('leaves out the power of a meter that was off, and keeps recorded zeros', async () => {
  mocks.streams = {
    time: [0, 10, 20, 740, 750],
    latlng: [0, 1, 2, 3, 4].map((i) => [47 + i / 1000, 19]),
    watts: [250, 0, 0, 0, 250],
    extrasMeta: { powerReadings: { gaps: [[20, 740]] } }
  }
  const gpx: string = await (handler as any)({})
  expect(gpx.match(/<trkpt /g)).toHaveLength(5)
  expect(gpx.match(/<gpxpx:PowerInWatts>\d+<\/gpxpx:PowerInWatts>/g)).toEqual([
    '<gpxpx:PowerInWatts>250</gpxpx:PowerInWatts>',
    '<gpxpx:PowerInWatts>0</gpxpx:PowerInWatts>',
    '<gpxpx:PowerInWatts>250</gpxpx:PowerInWatts>'
  ])
})
