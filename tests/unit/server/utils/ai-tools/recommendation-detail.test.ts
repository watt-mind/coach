import { it, expect, vi } from 'vitest'
import { recommendationTools } from '../../../../../server/utils/ai-tools/recommendations'
const { findById } = vi.hoisted(() => ({ findById: vi.fn() }))
vi.mock('../../../../../server/utils/repositories/recommendationRepository', () => ({
  recommendationRepository: { findById }
}))
it('returns only the current recommendation and its approval timestamp', async () => {
  const current = {
    id: 'rec',
    title: 'Adjust FTP',
    description: 'Raise to 255 W',
    generatedAt: new Date('2026-03-08T12:00Z'),
    status: 'ACTIVE'
  }
  findById.mockResolvedValue({ ...current, history: [{ description: 'old'.repeat(50000) }] })
  const result = await recommendationTools('runner', 'America/Denver').get_recommendation_details
    .execute!({ recommendation_id: 'rec' }, {} as any)
  expect(result).toMatchObject(current)
  expect(JSON.stringify(result).length).toBeLessThan(1000)
})
