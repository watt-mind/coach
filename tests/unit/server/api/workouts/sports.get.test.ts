import { expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/workouts/sports.get'
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.mock('../../../../../server/utils/coaching', () => ({
  getEffectiveUserId: async () => 'athlete'
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findMany: async () =>
        ['GravelRide', 'Swim', 'TrailRun', 'VirtualRide'].map((type) => ({ type }))
    }
  }
}))
it('offers the family filter even when all recent recordings are variants', async () => {
  expect(await handler({} as any)).toEqual([
    'GravelRide',
    'Ride',
    'Run',
    'Swim',
    'TrailRun',
    'VirtualRide'
  ])
})
