import { beforeEach, describe, expect, it, vi } from 'vitest'
import { availabilityTools } from '../../../../../server/utils/ai-tools/availability'
import { availabilityRepository } from '../../../../../server/utils/repositories/availabilityRepository'

vi.mock('../../../../../server/utils/repositories/availabilityRepository', () => ({
  availabilityRepository: { updateDay: vi.fn(async (_userId, dayOfWeek) => ({ dayOfWeek })) }
}))

const slot = {
  name: 'Ride',
  startTime: '07:00',
  duration: 60,
  activityTypes: ['Ride'],
  gymAccess: false,
  bikeAccess: true,
  indoorOnly: false
}
const update = (slots: any[]) =>
  (availabilityTools('user-1', {} as any).update_training_availability as any).execute({
    day_of_week: 1,
    slots
  })

describe('update_training_availability', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    [[slot], false],
    [[{ ...slot, indoorOnly: true }, slot], false],
    [[{ ...slot, indoorOnly: true }], true],
    [[], false]
  ])('takes the indoor restriction of the day from its slots', async (slots, indoorOnly) => {
    await update(slots)
    expect(availabilityRepository.updateDay).toHaveBeenCalledWith(
      'user-1',
      1,
      expect.objectContaining({ indoorOnly })
    )
  })

  it('refuses a slot without a duration', async () => {
    expect(await update([{ ...slot, duration: 0 }])).toHaveProperty('error')
    expect(availabilityRepository.updateDay).not.toHaveBeenCalled()
  })
})
