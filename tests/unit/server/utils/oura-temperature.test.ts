import { expect, it } from 'vitest'
import { normalizeOuraWellness } from '../../../../server/utils/oura'
it('preserves a recorded baseline temperature', () => {
  expect(
    normalizeOuraWellness(null, null, { temperature_deviation: 0 }, [], 'u', new Date())?.skinTemp
  ).toBe(0)
})

it('distinguishes zero sleep and recovery scores from missing scores', () => {
  const day = new Date('2026-12-24')
  expect(normalizeOuraWellness({ score: 0 }, null, { score: 0 }, [], 'u', day)).toMatchObject({
    sleepScore: 0,
    recoveryScore: 0,
    readiness: 0
  })
  expect(normalizeOuraWellness({}, null, {}, [], 'u', day)).toMatchObject({
    sleepScore: null,
    recoveryScore: null,
    readiness: null
  })
})
