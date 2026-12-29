import { expect, it } from 'vitest'
import { assertSameTitle } from '../../../../../server/utils/ai-tools/shown-title'

it.each([
  ['Half Marathon', 'Marathon'],
  ['Run', 'Long Run'],
  ['Marathon 2027', 'Marathon 2028'],
  ['Marathon', ''],
  ['', 'Marathon'],
  ['🏃', '🚴']
])('tells "%s" from "%s"', (stored, shown) => {
  expect(() => assertSameTitle(stored, shown)).toThrow('Nothing was changed')
})

it.each([
  ['Easy run', 'easy  Run'],
  ['Easy run 🏃', '"Easy run"'],
  ['5 x 1 km – Schwelle', '5x1km Schwelle'],
  ['Easy run', 'Easy run (2026-03-04)'],
  ['Easy run', 'Workout: Easy run'],
  ['Workout: Easy run', 'Workout: Easy run'],
  ['🏃', '🏃']
])('takes "%s" shown as %s', (stored, shown) => {
  expect(() => assertSameTitle(stored, shown)).not.toThrow()
})
