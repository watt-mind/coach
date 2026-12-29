import { expect, it } from 'vitest'
import { normalizeUltrahumanWellness } from '../../../../server/utils/ultrahuman'

const normalize = (metrics: Record<string, unknown>) =>
  normalizeUltrahumanWellness(
    { data: { metric_data: Object.entries(metrics).map(([type, object]) => ({ type, object })) } },
    'athlete',
    new Date('2026-12-28')
  )

it('stores steps and energy on days without a sleep or heart rate reading', () => {
  expect(
    normalize({ steps: { total: 5321 }, calories: { active: 321, total: 2060 } })
  ).toMatchObject({
    steps: 5321,
    activeCaloriesBurned: 321,
    totalCaloriesBurned: 2060
  })
  expect(normalize({ steps: { total: 0 }, calories: { active: 0, total: 1800 } })).toMatchObject({
    steps: null,
    activeCaloriesBurned: null,
    totalCaloriesBurned: 1800
  })
  expect(normalize({ steps: { total: 0 }, calories: { active: 0, total: 0 } })).toBeNull()
  expect(normalize({})).toBeNull()
})
