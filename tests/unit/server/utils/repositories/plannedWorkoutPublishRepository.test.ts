import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { plannedWorkoutPublishRepository } from '../../../../../server/utils/repositories/plannedWorkoutPublishRepository'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { plannedWorkoutPublishTarget: { updateMany: vi.fn() } }
}))

const updateMany = vi.mocked(prisma.plannedWorkoutPublishTarget.updateMany)

describe('plannedWorkoutPublishRepository.markUpdated', () => {
  beforeEach(() => {
    updateMany.mockReset()
  })

  it('forgets who created the event when the target moves to a different one', async () => {
    updateMany.mockResolvedValue({ count: 1 })

    await plannedWorkoutPublishRepository.markUpdated('pw-1', 'intervals', '222')

    expect(updateMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        plannedWorkoutId: 'pw-1',
        provider: 'intervals',
        AND: [{ externalId: { not: null } }, { externalId: { not: '222' } }]
      },
      data: expect.objectContaining({ externalId: '222', createdByCoachWatts: false })
    })
  })

  it('keeps who created the event when it is the same one', async () => {
    updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 })

    await expect(
      plannedWorkoutPublishRepository.markUpdated('pw-1', 'intervals', '111')
    ).resolves.toEqual({ count: 1 })

    const refresh = updateMany.mock.calls[1]![0]
    expect(refresh.where).toEqual({
      plannedWorkoutId: 'pw-1',
      provider: 'intervals',
      externalId: '111'
    })
    expect(refresh.data).not.toHaveProperty('createdByCoachWatts')
  })
})
