import { describe, expect, it, vi } from 'vitest'
import { availabilityRepository } from '../../../../../server/utils/repositories/availabilityRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    $transaction: vi.fn((all: unknown[]) => Promise.all(all)),
    trainingAvailability: { upsert: vi.fn() }
  }
}))

describe('availabilityRepository.updateDay', () => {
  it.each([
    [true, { outdoorOnly: false }],
    [false, {}]
  ])('ends an outdoor-only day when a slot is indoor (%s)', async (indoorOnly, cleared) => {
    const slots = [{ indoorOnly }]
    await availabilityRepository.updateDay('user-1', 2, { slots })

    expect(vi.mocked(prisma.trainingAvailability.upsert).mock.lastCall![0].update).toEqual({
      slots,
      ...cleared
    })
  })
})
