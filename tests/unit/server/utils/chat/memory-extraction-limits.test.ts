import { describe, expect, it, vi } from 'vitest'
import { extractMemoryCandidatesFromConversation } from '../../../../../server/utils/chat/memory-extraction'

const { generateObject } = vi.hoisted(() => ({ generateObject: vi.fn() }))
vi.mock('ai', () => ({ generateObject }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    llmUsage: { create: vi.fn().mockResolvedValue(null) },
    userMemory: { findMany: vi.fn(async () => [{ id: 'm1', content: 'Hates the treadmill' }]) }
  }
}))

describe('memory extraction length limits (CW-657)', () => {
  it('keeps the result when a text or the list runs long', async () => {
    const candidate = (index: number) => ({
      content: `Fact ${index}: ${'detail '.repeat(150)}`,
      scope: 'GLOBAL',
      category: 'PROFILE',
      confidence: 0.9,
      sensitive: false,
      rationale: 'because '.repeat(100)
    })
    const object = {
      shouldExtract: true,
      candidates: Array.from({ length: 8 }, (_, i) => candidate(i))
    }
    generateObject.mockResolvedValue({ object, usage: {} })

    const result = await extractMemoryCandidatesFromConversation({
      userId: 'user-1',
      messages: [{ role: 'user', content: 'I train before work.' }]
    })

    expect(generateObject.mock.calls[0]![0].schema.safeParse(object).success).toBe(true)
    expect(result.candidates).toHaveLength(6)
    // Also a reworded copy of a removed memory must not come back.
    expect(generateObject.mock.calls[0]![0].prompt).toContain(
      'Removed by the user:\n- Hates the treadmill'
    )
    expect(result.candidates[0]!.content.length).toBeLessThanOrEqual(800)
  })
})
