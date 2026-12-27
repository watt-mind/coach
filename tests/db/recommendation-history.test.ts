import { afterAll, beforeAll, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { recommendationRepository } from '../../server/utils/repositories/recommendationRepository'

const userId = 'recommendation-history-user'
const generatedAt = new Date('2026-08-10T10:00:00.123Z')

beforeAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({ data: { id: userId, email: 'recommendation-history@example.test' } })
  await prisma.recommendation.createMany({
    data: Array.from({ length: 7 }, (_, i) => ({
      id: `history-${i}`,
      userId,
      sourceType: 'workout',
      metric: 'Volume',
      period: 30,
      title: `Advice ${i}`,
      description: 'Text',
      priority: 'low',
      status: i === 6 ? 'ACTIVE' : 'DISMISSED',
      // Made by one generation
      generatedAt
    }))
  })
})

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
})

it('lists every closed recommendation once over the pages', async () => {
  const page = (skip: number) =>
    recommendationRepository.list(userId, { status: 'CLOSED', limit: 4, skip })
  const ids = [...(await page(0)), ...(await page(4))].map((rec) => rec.id)

  expect(new Set(ids).size).toBe(6)
  expect(await recommendationRepository.count(userId, { status: 'CLOSED' })).toBe(6)
})

it('dismisses only the version the athlete saw', async () => {
  const dismiss = (version: Date) =>
    recommendationRepository.updateVersion('history-6', userId, version, { status: 'DISMISSED' })

  expect(await dismiss(new Date('2026-08-09T10:00:00.000Z'))).toBe(false)
  expect((await recommendationRepository.findById('history-6', userId))?.status).toBe('ACTIVE')
  expect(await dismiss(new Date(generatedAt.toISOString()))).toBe(true)
})
