import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { availabilityRepository } from '../../../../../server/utils/repositories/availabilityRepository'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/repositories/availabilityRepository', () => ({
  availabilityRepository: { updateSchedule: vi.fn(), getFullSchedule: vi.fn(async () => []) }
}))

let handler: any
const save = (availability: unknown) => handler({ body: { availability } })

describe('POST /api/availability', () => {
  beforeAll(async () => {
    handler = (await import('../../../../../server/api/availability/index.post')).default
  })
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(availabilityRepository.updateSchedule).mockImplementation(
      async (_userId, days) => ({ count: days.length }) as any
    )
  })

  it.each([
    ['a repeated weekday', [{ dayOfWeek: 1 }, { dayOfWeek: 1 }]],
    ['a weekday out of range', [{ dayOfWeek: 7 }]],
    ['a missing weekday', [{ morning: true }]],
    ['a non-boolean flag', [{ dayOfWeek: 1, morning: 'yes' }]],
    [
      'a session without a duration',
      [{ dayOfWeek: 1, slots: [{ startTime: '07:00', duration: 0 }] }]
    ],
    ['a session without a time', [{ dayOfWeek: 1, slots: [{ startTime: '', duration: 60 }] }]],
    ['a non-array', { dayOfWeek: 1 }]
  ])('rejects %s without touching the saved schedule', async (_name, availability) => {
    await expect(save(availability)).rejects.toMatchObject({ statusCode: 400 })
    expect(availabilityRepository.updateSchedule).not.toHaveBeenCalled()
  })

  it('saves the days the settings page sends back, including stored null fields', async () => {
    const slots = [{ id: 'slot-1', name: 'Ride', startTime: '07:00', duration: 60 }]
    const stored = {
      id: 'row-1',
      userId: 'someone-else',
      dayOfWeek: 1,
      morning: false,
      preferredTypes: null,
      notes: null,
      slots
    }
    await expect(save([stored, { dayOfWeek: 0, slots: [], notes: '' }])).resolves.toEqual({
      success: true,
      count: 2
    })
    const [userId, days] = vi.mocked(availabilityRepository.updateSchedule).mock.calls[0]!
    expect(userId).toBe('user-1')
    expect(days[0]).toMatchObject({ dayOfWeek: 1, slots, notes: null })
    expect(days[0]).not.toHaveProperty('userId')
  })

  it('takes back a session that was saved before it needed a duration', async () => {
    const old = { name: 'Ride', startTime: '07:00', duration: 0, activityTypes: [] as string[] }
    vi.mocked(availabilityRepository.getFullSchedule).mockResolvedValue([
      { dayOfWeek: 1, slots: [old] }
    ] as any)

    // The mobile app sends every day it keeps, with the chosen sports added
    const kept = { dayOfWeek: 1, slots: [{ ...old, activityTypes: ['Ride'] }] }
    await expect(save([kept])).resolves.toEqual({ success: true, count: 1 })
    await expect(save([{ ...kept, dayOfWeek: 2 }])).rejects.toMatchObject({ statusCode: 400 })
  })

  it('clears the schedule when the list is empty', async () => {
    await expect(save([])).resolves.toEqual({ success: true, count: 0 })
    expect(availabilityRepository.updateSchedule).toHaveBeenCalledWith('user-1', [])
  })
})
