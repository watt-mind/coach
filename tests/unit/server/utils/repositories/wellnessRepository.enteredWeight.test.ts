import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'
import { athleteEditedFields } from '../../../../../server/utils/wellness-edits'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { wellness: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() } }
}))

const day = new Date('2026-12-27T00:00:00Z')
const stored = { id: 'w1', weight: 70, history: [], updatedAt: new Date('2026-12-27T06:00Z') }
const save = (weight: number) => wellnessRepository.saveEnteredWeight('u1', day, weight)
const written = () => vi.mocked(prisma.wellness.update).mock.calls[0]![0].data

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.wellness.findUnique).mockResolvedValue(stored as any)
})

describe('wellnessRepository.saveEnteredWeight', () => {
  it('drops the analysis written with another weight, and keeps the entry from imports', async () => {
    await save(72)

    expect(written()).toMatchObject({
      weight: 72,
      aiAnalysisJson: Prisma.DbNull,
      aiAnalysisStatus: 'NOT_STARTED',
      aiAnalyzedAt: null
    })
    expect(athleteEditedFields(written().history).has('weight')).toBe(true)
  })

  it('keeps the analysis when the athlete confirms the stored weight', async () => {
    await save(70)

    expect(written()).not.toHaveProperty('aiAnalysisStatus')
    expect(athleteEditedFields(written().history).has('weight')).toBe(true)
  })

  it('marks the weight of a day that it creates as entered', async () => {
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(null)

    await save(72)

    const { data } = vi.mocked(prisma.wellness.create).mock.calls[0]![0]
    expect(athleteEditedFields(data.history).has('weight')).toBe(true)
  })
})
