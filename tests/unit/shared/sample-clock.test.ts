import { expect, it } from 'vitest'
import { sampleClock } from '../../../shared/sample-clock'

it('reads each sample at most five times to establish cadence and coverage', () => {
  const times = Array.from({ length: 1000 }, (_, i) => (i < 500 ? i : i + 120))
  let reads = 0
  const clock = sampleClock(
    new Proxy(times, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++
        return Reflect.get(target, key, receiver)
      }
    })
  )
  expect(clock.seconds).toEqual(times.map(() => 1))
  expect(clock.pauses[500]).toBe(120)
  expect(reads).toBeLessThanOrEqual(5 * times.length)
})
