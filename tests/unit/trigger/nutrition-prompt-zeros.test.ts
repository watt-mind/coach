import { describe, expect, it, vi } from 'vitest'

import { buildNutritionSummary } from '../../../server/utils/report-engine'
import { buildAnalysisPrompt as lastThree } from '../../../trigger/analyze-last-3-nutrition'
import { buildAnalysisPrompt as lastSeven } from '../../../trigger/analyze-last-7-nutrition'

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({ prisma: {} }))

describe('zero macros in the report prompts', () => {
  it.each([
    ['report engine', buildNutritionSummary],
    ['three days', (days: any[]) => lastThree(days, {}, 'UTC')],
    ['seven days', (days: any[]) => lastSeven(days, {}, 'UTC')]
  ])('names a known zero and an unknown value apart: %s', (_label, build) => {
    const day = { date: new Date('2026-07-20'), calories: 400, protein: 0, proteinGoal: 100 }

    const known = build([{ ...day, carbs: 100, fat: 0 }])
    expect(known).toContain('Protein: 0g / 100g goal (0%)')
    expect(known).toContain('Fat: 0g')

    expect(build([{ ...day, carbs: 0, fat: 0 }])).toContain('Protein: N/Ag')
  })
})
