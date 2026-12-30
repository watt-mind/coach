import { fromJsonSchema } from '@modelcontextprotocol/server'
import type { ZodTypeAny } from 'zod/v3'
import { zodToJsonSchema } from 'zod-to-json-schema'

/**
 * The arguments of a client as the chat would pass them to the tool: with the defaults and the
 * conversions of its schema, which JSON Schema only describes. The SDK has done it for Zod 4.
 */
export function readMcpArguments(schema: unknown, args: Record<string, unknown>) {
  if (!schema || isZodV4Schema(schema)) return { args }
  const parsed = (schema as ZodTypeAny).safeParse(args)
  if (parsed.success) return { args: parsed.data as Record<string, unknown> }
  const issues = parsed.error.issues.map(({ path, message }) =>
    [path.join('.'), message].filter(Boolean).join(': ')
  )
  return { error: `Invalid arguments: ${issues.join('; ')}. Nothing was saved.` }
}

function isZodV4Schema(schema: unknown): schema is { _zod: unknown } {
  return typeof schema === 'object' && schema !== null && '_zod' in schema
}

export function toMcpInputSchema(schema: unknown) {
  if (!schema) return undefined
  if (isZodV4Schema(schema)) return schema

  const jsonSchema = zodToJsonSchema(schema as Parameters<typeof zodToJsonSchema>[0], {
    target: 'jsonSchema7'
  })
  delete jsonSchema.$schema

  return fromJsonSchema(jsonSchema as Parameters<typeof fromJsonSchema>[0])
}
