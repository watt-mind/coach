import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateObject, generateText } from 'ai'
import { z } from 'zod/v3'
import {
  buildModelProviderOptions,
  buildNoThinkingOptions,
  createModelProvider,
  isModelConfigured
} from '../../../../server/utils/ai-models'

const answer = (text: string) =>
  new Response(
    JSON.stringify({
      id: 'r1',
      created_at: 1,
      model: 'gpt-6-luna',
      output: [
        {
          type: 'message',
          id: 'm1',
          role: 'assistant',
          content: [{ type: 'output_text', text, annotations: [] }]
        }
      ],
      usage: {
        input_tokens: 100,
        input_tokens_details: { cached_tokens: 80 },
        output_tokens: 5,
        output_tokens_details: { reasoning_tokens: 2 }
      }
    }),
    { headers: { 'content-type': 'application/json' } }
  )

describe('models on Azure', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('AZURE_RESOURCE_NAME', 'coach-test')
    vi.stubEnv('AZURE_API_KEY', 'test-key')
    fetchMock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('asks the deployment named after the model and lets Azure store nothing', async () => {
    fetchMock.mockResolvedValue(answer('Rest today.'))
    const { text, usage } = await generateText({
      model: createModelProvider()('gpt-6-luna'),
      prompt: 'Hi',
      providerOptions: buildModelProviderOptions('gpt-6-luna', 'medium', 0)
    })

    expect(text).toBe('Rest today.')
    expect(usage.inputTokenDetails.cacheReadTokens).toBe(80)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toContain('https://coach-test.openai.azure.com/openai/v1/responses')
    expect(JSON.parse(init.body)).toMatchObject({
      model: 'gpt-6-luna',
      store: false,
      reasoning: { effort: 'medium' }
    })
  })

  it('stores nothing and thinks little when the caller names no options', async () => {
    fetchMock.mockResolvedValue(answer('{"name":"Oats"}'))
    const { object } = await generateObject({
      model: createModelProvider()('gpt-6-luna'),
      prompt: 'Hi',
      schema: z.object({ name: z.string(), note: z.string().optional() })
    })

    expect(object).toEqual({ name: 'Oats' })
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body)
    expect(body).toMatchObject({ store: false, reasoning: { effort: 'low' } })
    expect(body.text.format).toMatchObject({ type: 'json_schema', strict: false })
  })

  it('needs both keys', () => {
    vi.stubEnv('AZURE_API_KEY', '')
    expect(isModelConfigured('gpt-6-luna')).toBe(false)
    expect(() => createModelProvider()('gpt-6-luna')).toThrow('AZURE_API_KEY')
  })
})

describe('thinking options', () => {
  it('names the lowest effort of the GPT models "none"', () => {
    expect(buildModelProviderOptions('gpt-6-luna', 'minimal', 0)).toEqual({
      azure: { reasoningEffort: 'none' }
    })
  })

  it('gives Helium a thinking level', () => {
    expect(
      buildModelProviderOptions('gemini-helium', 'low', 2000).google.thinkingConfig
    ).toMatchObject({ thinkingLevel: 'low' })
  })

  it('turns thinking down only where the model would think on its own', () => {
    expect(buildNoThinkingOptions('gemini-3.1-flash-lite')).toEqual({})
    expect(buildNoThinkingOptions('gpt-6-luna')).toEqual({ azure: { reasoningEffort: 'none' } })
    expect(buildNoThinkingOptions('gemini-helium').google.thinkingConfig.thinkingLevel).toBe(
      'minimal'
    )
  })
})
