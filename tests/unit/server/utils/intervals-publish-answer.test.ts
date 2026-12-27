import { afterEach, expect, it, vi } from 'vitest'
import {
  createIntervalsPlannedWorkout,
  updateIntervalsPlannedWorkout
} from '../../../../server/utils/intervals'
import { getWorkoutDate } from '../../../../server/utils/nutrition-domain/workout'

const integration = { accessToken: 'token', externalUserId: 'i1' } as any
const workout = {
  date: new Date('2026-12-26'),
  startTime: '07:30',
  title: 'Ride',
  type: 'Ride',
  workout_doc: '- 30m 60%',
  durationSec: 1800
}
const answer = (event: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(event)))
  )

afterEach(() => vi.unstubAllGlobals())

it.each([{}, { description: null, moving_time: null }, null])(
  'completes the answer %j to an update with what was sent',
  async (event) => {
    answer(event)
    expect(await updateIntervalsPlannedWorkout(integration, '12', workout)).toMatchObject({
      id: '12',
      name: 'Ride',
      description: '- 30m 60%',
      start_date_local: '2026-12-26T07:30:00',
      moving_time: 1800
    })
  }
)

it('keeps what Intervals.icu answers', async () => {
  const event = { id: 12, name: 'Other', description: '- 31m 60%', moving_time: 1860 }
  answer(event)
  const updated = await updateIntervalsPlannedWorkout(integration, '12', workout)
  expect(updated).toMatchObject(event)
  expect(updated).not.toHaveProperty('duration')
})

it.each([null, ''])(
  'sends the time that fueling assumes for a workout without one (%j)',
  async (startTime) => {
    answer({ id: 12 })
    const saved = { ...workout, startTime }
    const events = [
      await createIntervalsPlannedWorkout(integration, saved),
      await updateIntervalsPlannedWorkout(integration, '12', saved)
    ]
    const planned = { date: workout.date, completed: false, startTime }
    const fueled = new Date(getWorkoutDate(planned, 'UTC')).toISOString().slice(0, 19)

    for (const { start_date_local } of vi
      .mocked(fetch)
      .mock.calls.map(([, init]) => JSON.parse(String(init!.body)))) {
      expect(start_date_local).toBe(fueled)
    }
    expect(events).toHaveLength(2)
  }
)

it('makes up no id for a new event', async () => {
  answer({})
  expect(await createIntervalsPlannedWorkout(integration, workout)).toEqual({})
})
