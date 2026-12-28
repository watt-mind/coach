import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseEventStartTime } from '../../../../../server/utils/event-schedule'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const readBody = vi.fn()
vi.stubGlobal('readBody', readBody)
vi.stubGlobal('getRouterParam', () => 'ev-1')

const { createEventForUser, updateEventForUser, findFirst } = vi.hoisted(() => ({
  createEventForUser: vi.fn(),
  updateEventForUser: vi.fn(),
  findFirst: vi.fn()
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/event-service', () => ({
  createEventForUser,
  updateEventForUser
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { event: { findFirst } } }))

const body = (startTime: string) => ({ title: 'Fondo', date: '2026-10-15', startTime })

describe('event start time', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['07:30', '07:30'],
    ['7:30', '07:30'],
    ['7:30 AM', '07:30'],
    ['7:30 pm', '19:30'],
    ['12:05 a.m.', '00:05'],
    ['12:00 PM', '12:00'],
    ['23:59:00', '23:59'],
    ['', '']
  ])('reads "%s" as "%s"', (input, expected) => {
    expect(parseEventStartTime(input)).toBe(expected)
  })

  it.each(['25:99', 'abc', '24:00', '7', '13:00 PM', '0:30 AM'])('refuses "%s"', async (time) => {
    const post = (await import('../../../../../server/api/events/index.post')).default
    readBody.mockResolvedValue(body(time))

    await expect(post({} as any)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Enter the start time as HH:MM, for example 07:30.'
    })
    expect(createEventForUser).not.toHaveBeenCalled()
  })

  it('stores a typed time as HH:MM', async () => {
    const post = (await import('../../../../../server/api/events/index.post')).default
    readBody.mockResolvedValue(body('7:30 AM'))
    await post({} as any)

    expect(createEventForUser.mock.calls[0]![1].startTime).toBe('07:30')
  })

  it('lets a stored odd value be sent back on an edit, but no new one', async () => {
    const put = (await import('../../../../../server/api/events/[id].put')).default
    findFirst.mockResolvedValue({ startTime: 'early morning' })

    readBody.mockResolvedValue(body('early morning'))
    await put({} as any)
    expect(updateEventForUser.mock.calls[0]![2].startTime).toBe('early morning')

    readBody.mockResolvedValue(body('abc'))
    await expect(put({} as any)).rejects.toMatchObject({ statusCode: 400 })
    expect(updateEventForUser).toHaveBeenCalledTimes(1)
  })
})
