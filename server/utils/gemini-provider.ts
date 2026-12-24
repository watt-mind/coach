import { createGoogle } from '@ai-sdk/google'

type JsonSchema = Record<string, any> | boolean

const isPlainObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Keep the parts of a JSON schema that shape Gemini's answer and drop the limits around them.
 *
 * Since 4.0.148 `@ai-sdk/google` forwards schemas untouched. Before, it dropped bounds, patterns,
 * defaults and `additionalProperties`. Gemini compiles every bound into a size-limited grammar and
 * answers 400 once a schema outgrows it, which our workout schemas could do. Callers validate or
 * clamp the values themselves, so the request stays as strict as it always was.
 */
export function simplifySchemaForGemini(schema: JsonSchema): JsonSchema {
  if (!isPlainObject(schema)) return schema

  const result: Record<string, any> = {}
  for (const key of ['type', 'description', 'format', 'required', 'enum']) {
    if (schema[key] !== undefined) result[key] = schema[key]
  }
  if (schema.const !== undefined) result.enum = [schema.const]

  if (isPlainObject(schema.properties)) {
    result.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([name, value]) => [
        name,
        simplifySchemaForGemini(value)
      ])
    )
  }
  if (schema.items !== undefined) {
    result.items = Array.isArray(schema.items)
      ? schema.items.map(simplifySchemaForGemini)
      : simplifySchemaForGemini(schema.items)
  }
  for (const key of ['allOf', 'anyOf', 'oneOf']) {
    if (Array.isArray(schema[key])) result[key] = schema[key].map(simplifySchemaForGemini)
  }

  return result
}

/** Simplify every tool and output schema in a Gemini request body. */
export function simplifyGeminiRequestBody(body: string): string {
  const request = JSON.parse(body)

  if (request.generationConfig?.responseJsonSchema) {
    request.generationConfig.responseJsonSchema = simplifySchemaForGemini(
      request.generationConfig.responseJsonSchema
    )
  }
  if (Array.isArray(request.tools)) {
    for (const tool of request.tools) {
      for (const declaration of tool.functionDeclarations ?? []) {
        if (declaration.parametersJsonSchema) {
          declaration.parametersJsonSchema = simplifySchemaForGemini(
            declaration.parametersJsonSchema
          )
        }
      }
    }
  }

  return JSON.stringify(request)
}

/** The Gemini provider every AI call uses. */
export function createGeminiProvider() {
  return createGoogle({
    apiKey: process.env.GEMINI_API_KEY,
    fetch: (input, init) =>
      globalThis.fetch(
        input,
        typeof init?.body === 'string'
          ? { ...init, body: simplifyGeminiRequestBody(init.body) }
          : init
      )
  })
}

/**
 * Fail on an answer without text. The AI SDK reports a prompt that Gemini blocked as an empty
 * success, which would otherwise be stored as a real answer.
 */
export function assertGeminiText(text: string, finishReason?: string): void {
  if (text.trim()) return
  throw new Error(
    finishReason === 'content-filter'
      ? 'Gemini returned no text: blocked by a content filter'
      : `Gemini returned no text (finish reason: ${finishReason ?? 'unknown'})`
  )
}
