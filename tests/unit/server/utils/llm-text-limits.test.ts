import { describe, expect, it, vi } from 'vitest'
import { enforceSchemaTextLimits, shortenText } from '../../../../server/utils/llm-text-limits'
import { generateStructuredAnalysis } from '../../../../server/utils/gemini'

const { generateObject } = vi.hoisted(() => ({ generateObject: vi.fn() }))
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateObject
}))
vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../server/utils/ai-operation-settings', () => ({
  getLlmOperationSettings: async () => ({
    modelId: 'gemini-test',
    thinkingLevel: 'low',
    thinkingBudget: 0
  })
}))

describe('shortenText (CW-657)', () => {
  it('leaves text within the limit unchanged', () => {
    expect(shortenText('Short enough.', 13)).toBe('Short enough.')
  })

  it('cuts after the last complete sentence', () => {
    expect(shortenText('You held 2.5 hours well. Then pace faded badly.', 30)).toBe(
      'You held 2.5 hours well.'
    )
  })

  it('does not take an abbreviation for a sentence end', () => {
    expect(shortenText('Add some easy work, e.g. spinning after intervals', 32)).toBe(
      'Add some easy work, e.g.…'
    )
  })

  it('cuts between words and marks the cut', () => {
    expect(shortenText('steady aerobic endurance riding', 20)).toBe('steady aerobic…')
  })

  it('cuts Chinese and Japanese text at a full stop', () => {
    expect(shortenText('今天状态很好。明天需要休息一下。', 12)).toBe('今天状态很好。')
  })

  it('never cuts inside a markdown link or a URL', () => {
    const text = 'Read this [recovery guide](https://example.com/guide) today'
    expect(shortenText(text, 40)).toBe('Read this…')
    expect(shortenText('See https://example.com/a/very/long/path', 20)).toBe('See…')
  })

  it('keeps the label of a link that opens the text', () => {
    expect(shortenText('[guide](https://example.com/a/very/long/path) now', 20)).toBe('guide now')
  })

  it.each([
    ['**Keep your cadence high today', 20, 'Keep your cadence…'],
    ['Note: **keep your cadence high today', 20, 'Note: keep your…'],
    ['*Keep your cadence high* today', 20, 'Keep your cadence…'],
    ['Note: _keep your cadence high_ today', 20, 'Note: keep your…'],
    ['Run `npm install` then `npm test` now', 30, 'Run `npm install` then npm…'],
    ['**abcdefgh** and more', 12, 'abcdefgh…'],
    ['**今天状态很好明天需要休息一下**', 10, '今天状态很好明…'],
    ['**🚴🚴🚴🚴**', 6, '🚴…'],
    ['**[guide](https://example.com/a/very/long/path)** now', 20, '**guide** now']
  ])('removes only the unmatched marker from "%s"', (text, limit, expected) => {
    expect(shortenText(text, limit)).toBe(expected)
  })

  it('leaves complete italics and lone asterisks alone', () => {
    expect(shortenText('*Easy* day, 3 * 10 min of work after', 30)).toBe(
      '*Easy* day, 3 * 10 min of…'
    )
  })

  it('drops an emphasis marker left open and keeps surrogate pairs whole', () => {
    expect(shortenText('Keep your **cadence high today', 20)).toBe('Keep your cadence…')
    expect(shortenText('🚴🚴🚴🚴', 4)).toBe('🚴…')
  })
})

const schema = {
  type: 'object',
  properties: {
    status: { type: 'string', maxLength: 3, enum: ['moderate'] },
    id: { type: 'string', maxLength: 3, format: 'uuid' },
    note: { type: 'string' },
    sections: {
      type: 'array',
      items: { type: 'object', properties: { title: { type: 'string', maxLength: 10 } } }
    }
  }
}

const response = {
  status: 'moderate',
  id: '1234567890',
  note: 'n'.repeat(100),
  sections: [{ title: 'A slightly long one' }, { title: 'word '.repeat(50) }]
}

describe('schema text limits (CW-657)', () => {
  it('shortens only free text that runs past twice its maxLength', () => {
    const { value, shortened } = enforceSchemaTextLimits(response, schema)

    expect(value).toEqual({
      ...response,
      sections: [{ title: 'A slightly long one' }, { title: 'word word word word…' }]
    })
    expect(shortened).toEqual([{ path: 'sections[1].title', from: 250, to: 20 }])
  })

  it('applies to generateStructuredAnalysis results and logs the field', async () => {
    generateObject.mockResolvedValue({ object: response, usage: {} })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const result = await generateStructuredAnalysis<typeof response>('prompt', schema)

    expect(result.sections[1]!.title).toBe('word word word word…')
    expect(generateObject).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(
      '[Gemini] Shortened overlong fields',
      expect.objectContaining({ fields: [{ path: 'sections[1].title', from: 250, to: 20 }] })
    )
    warn.mockRestore()
  })
})
