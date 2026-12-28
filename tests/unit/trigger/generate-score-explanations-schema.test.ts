import { describe, expect, it } from 'vitest'
import {
  nutritionScoreExplanationSchema,
  workoutScoreExplanationSchema
} from '../../../trigger/generate-score-explanations'

/**
 * CW-652. This file tests declaration: `maxLength` is stripped by
 * `@ai-sdk/google`, so only the `description` wording reaches the model.
 */

type Node = {
  type?: string
  enum?: unknown[]
  maxLength?: number
  description?: string
  properties?: Record<string, Node>
  items?: Node
}

function freeTextStrings(node: Node, path = ''): Array<[string, Node]> {
  const own: Array<[string, Node]> = node.type === 'string' && !node.enum ? [[path, node]] : []
  const children = Object.entries(node.properties ?? {}).flatMap(([key, child]) =>
    freeTextStrings(child, `${path}/${key}`)
  )
  const items = node.items ? freeTextStrings(node.items, `${path}/[]`) : []
  return [...own, ...children, ...items]
}

describe.each([
  ['nutrition', nutritionScoreExplanationSchema],
  ['workout', workoutScoreExplanationSchema]
])('%s score explanation schema — declared free-text length intent', (_name, schema) => {
  const strings = freeTextStrings(schema as Node)

  it('declares a maxLength and a matching stated length on every free-text string', () => {
    // 5 metrics x (summary, title, analysis point), and for nutrition a recommendation's two texts
    expect(strings).toHaveLength(_name === 'nutrition' ? 25 : 15)
    for (const [path, node] of strings) {
      expect(node.maxLength, path).toBeTypeOf('number')
      expect(node.description, path).toContain(`max ${node.maxLength} characters`)
    }
  })

  it('declares the expected lengths', () => {
    const lengths = Object.fromEntries(strings.map(([path, node]) => [path, node.maxLength]))

    expect(lengths['/overall/executive_summary']).toBe(500)
    expect(lengths['/overall/sections/[]/title']).toBe(80)
    expect(lengths['/overall/sections/[]/analysis_points/[]']).toBe(400)
  })
})
