import { describe, expect, it, vi } from 'vitest'

import { SERVER_MESSAGES } from '../../../../../shared/server-messages'
import { refreshStoredFuelingPlans } from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import { plannedWorkoutRepository } from '../../../../../server/utils/repositories/plannedWorkoutRepository'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const date = new Date('2026-07-22T00:00:00Z')

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    getById: vi.fn(async () => ({ id: 'w1', date })),
    update: vi.fn(async () => ({ id: 'w1' }))
  }
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))

describe('POST /api/planned-workouts/:id/skip', () => {
  it('refuses to skip a calendar note', async () => {
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValueOnce({ category: 'Note' } as any)
    const handler: any = (await import('../../../../../server/api/planned-workouts/[id]/skip.post'))
      .default
    await expect(handler({ context: { params: { id: 'w1' } } })).rejects.toMatchObject({
      statusCode: 409
    })
    expect(plannedWorkoutRepository.update).not.toHaveBeenCalled()
  })
  it('does not restore a skip after a second reschedule', async () => {
    const count = vi.fn()
    vi.mocked(plannedWorkoutRepository.update).mockImplementationOnce((async (
      _id: string,
      _userId: string,
      _data: object,
      beforeUpdate: any
    ) => beforeUpdate({ date }, { workout: { count } })) as any)
    const handler: any = (await import('../../../../../server/api/planned-workouts/[id]/skip.post'))
      .default
    await expect(
      handler({ context: { params: { id: 'w1' } }, body: { sourceDate: '2026-07-21' } })
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(count).not.toHaveBeenCalled()
  })
  it('refreshes the day of the skipped workout', async () => {
    const handler = (await import('../../../../../server/api/planned-workouts/[id]/skip.post'))
      .default as any

    await handler({ context: { params: { id: 'w1' } } })

    expect(refreshStoredFuelingPlans).toHaveBeenCalledWith('user-1', [date], expect.any(String))
  })

  it('refuses a workout with a visible recorded activity (CW-1441)', async () => {
    const count = vi.fn(async () => 1)
    vi.mocked(plannedWorkoutRepository.update).mockImplementationOnce((async (
      _id: string,
      _userId: string,
      _data: object,
      beforeUpdate: any
    ) => beforeUpdate({}, { workout: { count } })) as any)
    const handler = (await import('../../../../../server/api/planned-workouts/[id]/skip.post'))
      .default as any

    await expect(handler({ context: { params: { id: 'w1' } } })).rejects.toMatchObject({
      statusCode: 409
    })
    expect(count).toHaveBeenCalledWith({ where: { plannedWorkoutId: 'w1', isDuplicate: false } })
  })

  it('refuses a workout that the athlete marked as done', async () => {
    const count = vi.fn(async () => 0)
    vi.mocked(plannedWorkoutRepository.update).mockImplementationOnce((async (
      _id: string,
      _userId: string,
      _data: object,
      beforeUpdate: any
    ) => beforeUpdate({ completed: true }, { workout: { count } })) as any)
    const handler = (await import('../../../../../server/api/planned-workouts/[id]/skip.post'))
      .default as any

    await expect(handler({ context: { params: { id: 'w1' } } })).rejects.toMatchObject({
      statusCode: 409,
      message: SERVER_MESSAGES.planned_skip_done
    })
  })
})
