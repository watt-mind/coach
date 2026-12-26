import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { sampleTimeline } from '../../../../app/components/workouts/detail/sampleTimeline'
it('samples the supplied private recording in alignment and keeps the public fetch', () => {
  const time = Array.from({ length: 5001 }, (_, i) => i)
  const data = sampleTimeline({ time, watts: time.map((i) => i + 1), cadence: [] })!
  expect(data.time).toHaveLength(2000)
  expect(data.watts).toEqual((data.time as number[]).map((i) => i + 1))
  expect((data.time as number[]).at(-1)).toBe(5000)
  expect(data.cadence).toBeUndefined()
  expect(time).toHaveLength(5001)
  const chart = readFileSync('app/components/WorkoutTimeline.vue', 'utf8')
  expect(chart).toContain('!props.publicToken && props.recording !== undefined')
  expect(chart).toContain('/api/share/workouts/')
  expect(readFileSync('app/pages/workouts/[id]/index.vue', 'utf8')).toContain(
    ':recording="workout.streams"'
  )
})
