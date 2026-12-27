import { afterAll, beforeAll, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { wellnessRepository } from '../../server/utils/repositories/wellnessRepository'

const userId = 'raw-readiness'
const day = (number: number) => new Date(Date.UTC(2026, 4, number))
const clean = () => prisma.user.deleteMany({ where: { id: userId } })

beforeAll(async () => {
  await clean()
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test` } })
  await prisma.wellness.createMany({
    data: [1, 2, 3, 4].map((number) => ({
      userId,
      date: day(number),
      rawJson: { readiness: number + 0.5, samples: [1, 2, 3] }
    }))
  })
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

it('reads the readiness of the first and last day, newest first', async () => {
  await expect(wellnessRepository.getRawReadiness(userId, day(2), day(3))).resolves.toEqual([
    { readiness: 3.5 },
    { readiness: 2.5 }
  ])
})
