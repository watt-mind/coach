import { beforeEach, describe, expect, it, vi } from 'vitest'

import { runAnalyzeNutrition } from '../../../trigger/analyze-nutrition'
import { generateStructuredAnalysis } from '../../../server/utils/gemini'

const rows = vi.hoisted(() => ({ status: 'NOT_STARTED' }))
const consent = vi.hoisted(() => ({ granted: false }))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({
  prisma: { user: { findUnique: vi.fn(async () => ({ aiConsentGranted: consent.granted })) } }
}))
vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn(async () => ({ aiAutoAnalyzeNutrition: false }))
}))
vi.mock('../../../server/utils/gemini', () => ({ generateStructuredAnalysis: vi.fn() }))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getByIdInternal: vi.fn(async () => ({ id: 'n-1', userId: 'user-1' })),
    updateStatus: vi.fn(async (_id: string, status: string) => {
      rows.status = status
    }),
    updateAnalysis: vi.fn(async (_id: string, from: string[], data: any) => {
      if (!from.includes(rows.status)) return false
      rows.status = data.aiAnalysisStatus
      return true
    })
  }
}))

describe('automatic nutrition analysis after the AI permission was withdrawn', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['keeps an analysis that the athlete started meanwhile', 'COMPLETED', 1, 'COMPLETED'],
    ['releases the row that it claimed', 'NOT_STARTED', 1, 'NOT_STARTED'],
    ['releases the row of its own earlier attempt', 'PROCESSING', 2, 'NOT_STARTED']
  ])('%s', async (_name, before, attemptNumber, after) => {
    rows.status = before

    await expect(
      runAnalyzeNutrition({ nutritionId: 'n-1', source: 'AUTOMATIC' }, { attemptNumber } as any)
    ).resolves.toMatchObject({ skipped: true })

    expect(rows.status).toBe(after)
    expect(generateStructuredAnalysis).not.toHaveBeenCalled()
  })
})

it('releases an automatic run whose switch was turned off while it waited', async () => {
  consent.granted = true
  rows.status = 'NOT_STARTED'

  await expect(
    runAnalyzeNutrition({ nutritionId: 'n-1', source: 'AUTOMATIC' })
  ).resolves.toMatchObject({ skipped: true, reason: 'TURNED_OFF' })

  expect(rows.status).toBe('NOT_STARTED')
  expect(generateStructuredAnalysis).not.toHaveBeenCalled()
})
