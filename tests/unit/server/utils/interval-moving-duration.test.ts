import { describe, expect, it } from 'vitest'
import { detectIntervals } from '../../../../server/utils/interval-detection'

const steadyRun = (pauseSeconds: number) => {
  const times = Array.from({ length: 1801 }, (_, i) => (i <= 900 ? i : i + pauseSeconds))
  return detectIntervals(
    times,
    times.map(() => 1000 / 360),
    'pace',
    3.2
  )
}

describe('the moving duration of a detected interval', () => {
  it('leaves out a pause in the recording, as the average pace does', () => {
    const [interval] = steadyRun(150)
    expect(interval).toMatchObject({ duration: 1950, moving_duration: 1800 })
  })

  it('is absent without a pause', () => {
    expect(steadyRun(0)[0]).not.toHaveProperty('moving_duration')
  })
})
