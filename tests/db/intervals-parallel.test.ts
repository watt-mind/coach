import { afterEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { IntervalsService } from '../../server/utils/services/intervalsService'
import { fetchIntervalsPlannedWorkouts } from '../../server/utils/intervals'
vi.mock('../../server/utils/intervals', async (original) => ({
  ...(await original<object>()),
  fetchIntervalsPlannedWorkouts: vi.fn()
}))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
const userId = 'parallel-intervals'
const day = new Date('2026-03-16')
const sync = () => IntervalsService.syncPlannedWorkouts(userId, day, new Date('2026-03-17'))
afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
})
it('retains a calendar item imported by a second sync while the earlier request was waiting', async () => {
  await prisma.user.create({
    data: {
      id: userId,
      email: userId + '@example.test',
      integrations: { create: { provider: 'intervals', accessToken: 'test' } }
    }
  })
  const page = Promise.withResolvers<never[]>()
  vi.mocked(fetchIntervalsPlannedWorkouts)
    .mockReturnValueOnce(page.promise)
    .mockResolvedValueOnce([
      {
        id: 456,
        name: 'Ride',
        category: 'WORKOUT',
        type: 'Ride',
        start_date_local: '2026-03-16T08:00:00',
        moving_time: 1800
      }
    ] as any)
  const earlier = sync()
  await vi.waitFor(() => expect(fetchIntervalsPlannedWorkouts).toHaveBeenCalledOnce())
  await sync()
  const saved = await prisma.plannedWorkout.findFirstOrThrow({ where: { userId } })
  page.resolve([])
  await earlier
  expect(await prisma.plannedWorkout.findMany({ where: { userId } })).toEqual([saved])
})
