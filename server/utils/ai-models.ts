import { createAzure } from '@ai-sdk/azure'
import { wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from 'ai'
import { getModelProvider, resolveModelId } from './ai-config'
import { createGeminiProvider } from './gemini-provider'

/** Whether the keys of the model's provider are set on this server. */
export function isModelConfigured(modelId: string): boolean {
  if (getModelProvider(modelId) === 'gemini') return Boolean(process.env.GEMINI_API_KEY)
  return Boolean(process.env.AZURE_RESOURCE_NAME && process.env.AZURE_API_KEY)
}

/**
 * Defaults for every request to Azure, wherever it is made. Without `store: false` Azure keeps the
 * athlete's prompts and answers for 30 days. Our schemas have optional fields, which the strict
 * mode refuses.
 */
const azureDefaults: LanguageModelMiddleware = {
  specificationVersion: 'v4',
  transformParams: async ({ params }) => ({
    ...params,
    providerOptions: {
      ...params.providerOptions,
      azure: {
        reasoningEffort: 'low',
        ...params.providerOptions?.azure,
        store: false,
        strictJsonSchema: false
      }
    }
  })
}

/** Gives the model for an id, from the provider that runs it. */
export function createModelProvider(): (modelId: string) => Exclude<LanguageModel, string> {
  const gemini = createGeminiProvider()
  return (modelId) => {
    if (getModelProvider(modelId) === 'gemini') return gemini(modelId)
    if (!isModelConfigured(modelId)) {
      throw new Error(`${modelId} needs AZURE_RESOURCE_NAME and AZURE_API_KEY`)
    }
    return wrapLanguageModel({
      model: createAzure({
        resourceName: process.env.AZURE_RESOURCE_NAME,
        apiKey: process.env.AZURE_API_KEY
      })(modelId),
      middleware: azureDefaults
    })
  }
}

/** Gemini 3 and newer take a thinking level, older models a token budget. */
const GEMINI_WITH_LEVELS = /^gemini-(3|4|helium)/

/** Thinking settings in the form that the model's provider expects. */
export function buildModelProviderOptions(
  modelId: string,
  thinkingLevel: string,
  thinkingBudget: number
) {
  const resolvedModelId = resolveModelId(modelId)
  const providerOptions: any = {}

  if (getModelProvider(resolvedModelId) === 'azure') {
    providerOptions.azure = {
      reasoningEffort: thinkingLevel === 'minimal' ? 'none' : thinkingLevel
    }
  } else if (GEMINI_WITH_LEVELS.test(resolvedModelId)) {
    // Gemini 3 Pro supports 'low' and 'high'
    // Gemini 3 Flash supports 'minimal', 'low', 'medium', 'high'
    let level = thinkingLevel
    if (resolvedModelId.includes('pro') && !['low', 'high'].includes(level)) {
      level = level === 'minimal' ? 'low' : 'high' // Map minimal/medium for Pro
    }

    providerOptions.google = {
      thinkingConfig: {
        thinkingLevel: level,
        includeThoughts: true
      }
    }
  } else if (thinkingBudget > 0) {
    providerOptions.google = {
      thinkingConfig: {
        thinkingBudget: thinkingBudget,
        includeThoughts: true
      }
    }
  }

  return providerOptions
}

/**
 * Options for a call that needs no thinking. Helium thinks a lot and Azure models a little when
 * nothing is said; the older Gemini models keep their own default.
 */
export function buildNoThinkingOptions(modelId: string) {
  const usesOwnDefault = /^gemini-(?!4|helium)/.test(resolveModelId(modelId))
  return usesOwnDefault ? {} : buildModelProviderOptions(modelId, 'minimal', 0)
}
