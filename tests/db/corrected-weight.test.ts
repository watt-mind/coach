import { afterAll, beforeEach, expect, it } from 'vitest'
import { athleteMetricsService } from '../../server/utils/athleteMetricsService'
import { prisma } from '../../server/utils/db'
import { bodyMeasurementRepository } from '../../server/utils/repositories/bodyMeasurementRepository'
import { bodyMeasurementService } from '../../server/utils/services/bodyMeasurementService'

const userId = 'corrected-weight'
const date = new Date('2026-03-02T00:00:00Z')
const clean = () => prisma.user.deleteMany({ where: { id: userId } })

beforeEach(async () => {
  await clean()
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, weight: 72 } })
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

it.each([
  ['corrected after', ['intervals', 'manual_edit']],
  ['entered before', ['manual_edit', 'intervals']]
])('takes the weight the athlete %s the sync of the same day', async (_when, sources) => {
  for (const source of sources) {
    const weight = source === 'intervals' ? 72 : 71
    await bodyMeasurementService.recordWellnessMetrics(userId, { id: 'w1', date, weight }, source)
  }

  await athleteMetricsService.releaseSyncedWeight(userId, 72)

  expect((await bodyMeasurementRepository.getLatestForMetric(userId, 'weight'))?.value).toBe(71)
  expect((await prisma.user.findUnique({ where: { id: userId } }))?.weight).toBe(71)
})
