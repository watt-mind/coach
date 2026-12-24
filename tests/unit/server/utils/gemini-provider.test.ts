import { generateObject, generateText, jsonSchema, tool } from 'ai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertGeminiText,
  createGeminiProvider,
  simplifySchemaForGemini
} from '../../../../server/utils/gemini-provider'

const answer = (text: string) =>
  Response.json({
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }
  })

const stubGemini = (response: () => Response) => {
  vi.stubEnv('GEMINI_API_KEY', 'test')
  const fetchMock = vi.fn(async (_input: any, _init: any) => response())
  vi.stubGlobal('fetch', fetchMock)
  return () => JSON.parse(fetchMock.mock.calls[0]![1].body)
}

const boundedSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  type: 'object',
  properties: {
    default: { type: 'string', pattern: '^a', maxLength: 3, default: 'a' },
    pace: { type: ['number', 'null'], exclusiveMinimum: 0, maximum: 9, description: 'Pace' },
    kind: { const: 'ride' },
    list: { type: 'array', minItems: 1, items: { type: 'integer', minimum: 1 } }
  },
  required: ['default'],
  additionalProperties: false
}
const simplifiedSchema = {
  type: 'object',
  properties: {
    default: { type: 'string' },
    pace: { type: ['number', 'null'], description: 'Pace' },
    kind: { enum: ['ride'] },
    list: { type: 'array', items: { type: 'integer' } }
  },
  required: ['default']
}

describe('Gemini provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('drops limits but keeps properties that share their names', () => {
    expect(simplifySchemaForGemini(boundedSchema)).toEqual(simplifiedSchema)
  })

  it('simplifies the output schema that reaches Gemini', async () => {
    const request = stubGemini(() => answer('{"default":"a"}'))

    await generateObject({
      model: createGeminiProvider()('gemini-2.5-flash'),
      schema: jsonSchema(boundedSchema as any),
      prompt: 'p'
    })

    expect(request().generationConfig.responseJsonSchema).toEqual(simplifiedSchema)
  })

  it('simplifies the tool schemas that reach Gemini', async () => {
    const request = stubGemini(() => answer('done'))

    await generateText({
      model: createGeminiProvider()('gemini-2.5-flash'),
      tools: { plan: tool({ description: 'd', inputSchema: jsonSchema(boundedSchema as any) }) },
      prompt: 'p'
    })

    expect(request().tools[0].functionDeclarations[0]).toMatchObject({
      name: 'plan',
      parametersJsonSchema: simplifiedSchema
    })
  })

  it('treats a blocked prompt as a failure instead of an empty answer', async () => {
    stubGemini(() => Response.json({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }))

    const { text, finishReason } = await generateText({
      model: createGeminiProvider()('gemini-2.5-flash'),
      prompt: 'p'
    })

    expect(() => assertGeminiText(text, finishReason)).toThrow('blocked by a content filter')
  })
})
