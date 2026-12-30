import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  vi.stubGlobal('defineRouteMeta', () => {})
  return {
    findFirst: vi.fn(async () => ({ id: 'ride', type: 'Ride', ftp: 230 })),
    attach: vi.fn(async (workout: object) => ({
      ...workout,
      streams: { time: [0, 1, 2, 3, 4, 5], watts: [200, 200, 200, 200, 200, 200] }
    }))
  }
})
vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  getRouterParam: () => 'ride'
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findFirst: mocks.findFirst } }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: mocks.attach
}))

it('reads just power and time for a single ride and preserves the shown FTP', async () => {
  const { default: handler } =
    await import('../../../../../server/api/workouts/[id]/power-curve.get')
  const result = await (handler as any)({})
  expect(result.summary).toMatchObject({ peak5s: 200, currentFTP: 230 })
  expect(mocks.attach).toHaveBeenCalledWith(expect.objectContaining({ id: 'ride' }), {
    series: ['time', 'watts']
  })
})
