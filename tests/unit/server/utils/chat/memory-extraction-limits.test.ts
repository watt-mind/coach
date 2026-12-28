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
    // What the athlete removed is not sent on.
    expect(generateObject.mock.calls[0]![0].prompt).not.toContain('Hates the treadmill')
    expect(result.candidates[0]!.content.length).toBeLessThanOrEqual(800)
  })
})

describe('the decision of the extraction (CW-1437)', () => {
  const candidates = [
    { content: 'I prefer morning rides', scope: 'GLOBAL', category: 'PREFERENCE', confidence: 0.9 }
  ]
  const extract = async (object: any) => {
    generateObject.mockImplementation(async ({ schema }) => ({
      object: schema.parse(object),
      usage: {}
    }))
    return extractMemoryCandidatesFromConversation({
      userId: 'user-1',
      messages: [{ role: 'user', content: 'I prefer morning rides' }]
    })
  }

  it('returns no candidates when it declined', async () => {
    expect(await extract({ shouldExtract: false, candidates })).toEqual({
      shouldExtract: false,
      candidates: []
    })
  })

  it('keeps the candidates when the model left the decision out', async () => {
    const result = await extract({ candidates })
    expect(result.shouldExtract).toBe(true)
    expect(result.candidates).toHaveLength(1)
  })
})
