import { describe, expect, it } from 'vitest'
import { athleteProfileSchema } from '../../../trigger/generate-athlete-profile'

/**
 * Regression guard for CW-368.
 *
 * The model returned several hundred KB of run-on prose for
 * `current_fitness_explanation_json.sections[].title` — a field meant to hold a
 * short heading. The response was cut off mid-string when the output token
 * budget ran out, so `generateObject` threw
 * `AI_JSONParseError: Unterminated string in JSON` and the entire otherwise
 * complete analysis was discarded.
 *
 * SCOPE — THIS FILE TESTS DECLARATION, NOT ENFORCEMENT.
 *
 * Nothing enforces `maxLength` at runtime: `@ai-sdk/google` strips it from the
 * request (its schema converter allowlists `minLength` but not `maxLength`), and
 * `generateStructuredAnalysis` calls `generateObject` without a `validate`
 * option, so responses are never length-checked. A green run here does **not**
 * mean an over-long value is impossible — only that the schema still declares
 * the intent and still carries the conciseness wording.
 *
 * That wording is the part that actually works. The provider does forward
 * `description`, so the description assertions below cover the real mitigation;
 * the `maxLength` assertions cover machine-readable intent and forward-compat
 * for whenever real enforcement lands. See the header comment on
 * `athleteProfileSchema` for the full detail.
 */

type JsonSchemaNode = {
  type?: string
  enum?: unknown[]
  maxLength?: number
  required?: string[]
  description?: string
  properties?: Record<string, JsonSchemaNode>
  items?: JsonSchemaNode
}

const schema = athleteProfileSchema as unknown as JsonSchemaNode

/** Resolve a slash-separated path through `properties` / `items`. */
function at(path: string): JsonSchemaNode {
  let node: JsonSchemaNode = schema
  for (const segment of path.split('/')) {
    const next = segment === '[]' ? node.items : node.properties?.[segment]
    expect(next, `missing schema node at "${path}" (segment "${segment}")`).toBeDefined()
    node = next as JsonSchemaNode
  }
  return node
}

/**
 * Every free-text string node in the schema, keyed by its path.
 *
 * Traverses `properties` and single-schema `items` only. It does **not** descend
 * into `anyOf` / `oneOf` / `allOf` / `$ref` / `additionalProperties` / tuple-form
 * (array) `items`. None of those appear in `athleteProfileSchema` today, so the
 * walk is currently exhaustive — but a future field added under any of them
 * would escape this guard silently. Extend the walker if you introduce one.
 */
function freeTextStrings(
  node: JsonSchemaNode,
  path = '',
  found: Array<[string, JsonSchemaNode]> = []
): Array<[string, JsonSchemaNode]> {
  if (node.type === 'string' && !node.enum) found.push([path, node])
  if (node.properties) {
    for (const [key, child] of Object.entries(node.properties)) {
      freeTextStrings(child, path ? `${path}/${key}` : key, found)
    }
  }
  if (node.items) freeTextStrings(node.items, `${path}/[]`, found)
  return found
}

const explanationJsonBlocks = [
  'athlete_scores/current_fitness_explanation_json',
  'athlete_scores/recovery_capacity_explanation_json',
  'athlete_scores/nutrition_compliance_explanation_json',
  'athlete_scores/training_consistency_explanation_json'
]

describe('athleteProfileSchema — declared free-text length intent (CW-368)', () => {
  it('declares a maxLength on every free-text string field, leaving none unbounded', () => {
    const unbounded = freeTextStrings(schema)
      .filter(([, node]) => typeof node.maxLength !== 'number')
      .map(([path]) => path)

    expect(unbounded, `free-text fields missing maxLength:\n${unbounded.join('\n')}`).toEqual([])
  })

  it.each(explanationJsonBlocks)(
    '%s declares a section-title maxLength well under 100 chars',
    (block) => {
      const title = at(`${block}/sections/[]/title`)

      expect(title.maxLength).toBeTypeOf('number')
      expect(title.maxLength).toBeLessThan(100)
      expect(title.maxLength).toBeGreaterThan(0)
    }
  )

  it.each(explanationJsonBlocks)(
    '%s tells the model a section title is a heading, not a paragraph',
    (block) => {
      const description = at(`${block}/sections/[]/title`).description ?? ''

      // This is the assertion that covers the *working* mitigation: the provider
      // forwards `description` but strips `maxLength`, so this wording is what
      // actually reaches Gemini and steers the field that failed in production.
      expect(description).toMatch(/not a sentence or a paragraph/i)
      expect(description).toMatch(/max 80 characters/i)
    }
  )

  it.each(explanationJsonBlocks)(
    '%s declares a maxLength on its other free-text fields',
    (block) => {
      expect(at(`${block}/executive_summary`).maxLength).toBe(500)
      expect(at(`${block}/sections/[]/analysis_points/[]`).maxLength).toBe(400)
      expect(at(`${block}/recommendations/[]/title`).maxLength).toBe(80)
      expect(at(`${block}/recommendations/[]/description`).maxLength).toBe(500)
    }
  )

  it('keeps short-label fields shorter than prose fields', () => {
    const sectionTitle = at('athlete_scores/current_fitness_explanation_json/sections/[]/title')
    const summary = at('athlete_scores/current_fitness_explanation_json/executive_summary')

    expect(sectionTitle.maxLength!).toBeLessThan(summary.maxLength!)
  })

  it('declares a maxLength on the top-level narrative fields too', () => {
    expect(at('title').maxLength).toBe(120)
    expect(at('executive_summary').maxLength).toBe(600)
    expect(at('current_fitness/status_label').maxLength).toBe(60)
    expect(at('current_fitness/key_points/[]').maxLength).toBe(300)
  })

  it('declares a maxLength on the flat score explanation strings', () => {
    for (const field of [
      'current_fitness_explanation',
      'recovery_capacity_explanation',
      'nutrition_compliance_explanation',
      'training_consistency_explanation',
      'hr_power_alignment_explanation'
    ]) {
      expect(at(`athlete_scores/${field}`).maxLength, field).toBe(800)
    }
  })
})

describe('athleteProfileSchema — explanation JSON factory (CW-653)', () => {
  const fitnessBlock = 'athlete_scores/current_fitness_explanation_json'
  const recoveryBlock = 'athlete_scores/recovery_capacity_explanation_json'

  it('preserves the exact subject wording on each block root', () => {
    expect(at(fitnessBlock).description).toBe('Structured explanation of current fitness')
    expect(at(recoveryBlock).description).toBe('Structured explanation of recovery capacity')
  })

  it('preserves the exact per-field descriptions in both blocks', () => {
    for (const block of [fitnessBlock, recoveryBlock]) {
      expect(at(`${block}/executive_summary`).description).toBe(
        '2-3 sentence overview (max 500 characters)'
      )
      expect(at(`${block}/sections/[]/analysis_points`).description).toBe(
        'Analysis points, each 1-2 sentences (max 400 characters per item)'
      )
      expect(at(`${block}/recommendations/[]/title`).description).toBe(
        'Short recommendation label of a few words — a heading, not a sentence or a paragraph (max 80 characters)'
      )
      expect(at(`${block}/recommendations/[]/description`).description).toBe(
        '1-3 sentences describing the recommendation (max 500 characters)'
      )
    }

    expect(at(`${fitnessBlock}/sections/[]/title`).description).toBe(
      'Short section label of a few words, e.g. "Aerobic Base" — a heading, not a sentence or a paragraph (max 80 characters)'
    )
    expect(at(`${recoveryBlock}/sections/[]/title`).description).toBe(
      'Short section label of a few words, e.g. "Sleep Consistency" — a heading, not a sentence or a paragraph (max 80 characters)'
    )
  })

  it('keeps both blocks structurally identical apart from subject and title example', () => {
    const fitness = at(fitnessBlock)
    const recovery = at(recoveryBlock)

    expect(Object.keys(fitness.properties ?? {}).sort()).toEqual(
      Object.keys(recovery.properties ?? {}).sort()
    )
    expect(fitness.required).toEqual(['executive_summary', 'sections', 'recommendations'])
    expect(recovery.required).toEqual(['executive_summary', 'sections', 'recommendations'])

    // Enum order is part of the generated schema value.
    for (const block of [fitnessBlock, recoveryBlock]) {
      expect(at(`${block}/sections/[]/status`).enum).toEqual([
        'excellent',
        'good',
        'moderate',
        'needs_improvement'
      ])
      expect(at(`${block}/recommendations/[]/priority`).enum).toEqual(['high', 'medium', 'low'])
    }

    // Normalizing only the two known wording differences must yield
    // deeply equal structures.
    const normalize = (node: unknown) =>
      JSON.parse(
        JSON.stringify(node, (_key, value: unknown) =>
          typeof value === 'string'
            ? value
                .replace(
                  'Structured explanation of current fitness',
                  'Structured explanation of SUBJECT'
                )
                .replace(
                  'Structured explanation of recovery capacity',
                  'Structured explanation of SUBJECT'
                )
                .replace('"Aerobic Base"', '"TITLE_EXAMPLE"')
                .replace('"Sleep Consistency"', '"TITLE_EXAMPLE"')
            : value
        )
      )
    expect(normalize(fitness)).toEqual(normalize(recovery))
  })

  it('builds each block from fresh nested objects with no shared references', () => {
    const subpaths = [
      '',
      '/executive_summary',
      '/sections',
      '/sections/[]',
      '/sections/[]/title',
      '/sections/[]/status',
      '/recommendations',
      '/recommendations/[]'
    ]
    for (const sub of subpaths) {
      expect(at(`${fitnessBlock}${sub}`), `${sub || '(root)'}`).not.toBe(
        at(`${recoveryBlock}${sub}`)
      )
    }
  })
})

describe('athleteProfileSchema — nutrition and consistency explanation JSON (CW-651)', () => {
  it.each([
    ['nutrition_compliance', 'nutrition compliance', 'Protein Intake'],
    ['training_consistency', 'training consistency', 'Weekly Adherence']
  ])('declares a structured %s block', (score, subject, titleExample) => {
    const block = at(`athlete_scores/${score}_explanation_json`)

    expect(block.description).toBe(`Structured explanation of ${subject}`)
    expect(block.required).toEqual(['executive_summary', 'sections', 'recommendations'])
    expect(at(`athlete_scores/${score}_explanation_json/sections/[]/title`).description).toContain(
      `e.g. "${titleExample}"`
    )
  })
})
