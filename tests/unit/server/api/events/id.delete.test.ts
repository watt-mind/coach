import { beforeEach, expect, it, vi } from 'vitest'
import { requireAuth } from '../../../../../server/utils/auth-guard'
import { eventRepository } from '../../../../../server/utils/repositories/eventRepository'
import { syncEventToIntervals } from '../../../../../server/utils/intervals-sync'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'ev-1')
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/goal-deadlines', () => ({
  keepGoalDeadlines: vi.fn((_userId, _event, change) => change())
}))
vi.mock('../../../../../server/utils/intervals-sync', () => ({ syncEventToIntervals: vi.fn() }))
vi.mock('../../../../../server/utils/repositories/eventRepository', () => ({
  eventRepository: { getById: vi.fn(), delete: vi.fn() }
}))

const run = async () =>
  ((await import('../../../../../server/api/events/[id].delete')).default as any)({})
const race = { id: 'ev-1', userId: 'user-1', source: 'intervals', externalId: '42' }

beforeEach(() => vi.clearAllMocks())

it("doesn't touch a public event of another athlete", async () => {
  vi.mocked(eventRepository.getById).mockResolvedValue({ ...race, userId: 'user-2' } as any)

  await expect(run()).rejects.toMatchObject({ statusCode: 403 })
  expect(syncEventToIntervals).not.toHaveBeenCalled()
  expect(eventRepository.delete).not.toHaveBeenCalled()
})

it('removes an own event from Intervals.icu too, also for apps that may write goals', async () => {
  vi.mocked(eventRepository.getById).mockResolvedValue(race as any)

  await expect(run()).resolves.toEqual({ success: true })
  expect(requireAuth).toHaveBeenCalledWith({}, ['goal:write'])
  expect(syncEventToIntervals).toHaveBeenCalledWith('DELETE', race, 'user-1')
  expect(eventRepository.delete).toHaveBeenCalledWith('ev-1', 'user-1')
})
