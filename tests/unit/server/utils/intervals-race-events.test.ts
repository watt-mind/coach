import { afterEach, expect, it, vi } from 'vitest'
import {
  fetchIntervalsEvent,
  updateIntervalsPlannedWorkout
} from '../../../../server/utils/intervals'
import {
  buildIntervalsSyncPayload,
  importedCategory
} from '../../../../server/utils/planned-workout-sync-payload'

const integration = { accessToken: 'token', externalUserId: 'i1' } as any
const answer = (body: unknown, status = 200) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status }))
  )

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['RACE_A', 'RACE_A'],
  ['RACE_C', 'RACE_C'],
  ['WORKOUT', 'WORKOUT'],
  ['EVENT', 'WORKOUT'],
  [undefined, 'WORKOUT']
])('sends the category %s of a planned workout as %s', async (category, sent) => {
  answer({ id: 12 })
  const workout = { date: new Date('2026-12-26'), title: 'Race', type: 'Run', category }
  await updateIntervalsPlannedWorkout(integration, '12', workout)
  const [, options] = vi.mocked(fetch).mock.calls[0]!
  expect(JSON.parse(options!.body as string).category).toBe(sent)
})

it.each([
  ['a removed distance', { rawJson: { distance: 45000 } }, 0],
  ['no distance that was never there', { rawJson: {} }, undefined],
  ['a new distance', { distanceMeters: 8000, rawJson: { distance: 45000 } }, 8000]
])('sends %s, and a stored 7:30 as 07:30 (CW-1565)', async (_name, fields, distance) => {
  answer({ id: 12 })
  const workout = {
    id: 'w1',
    date: new Date('2026-12-26'),
    startTime: '7:30',
    title: 'Run',
    type: 'Run',
    distanceMeters: null,
    ...fields
  }
  const payload = await buildIntervalsSyncPayload('user-1', workout)
  await updateIntervalsPlannedWorkout(integration, '12', payload)
  const [, options] = vi.mocked(fetch).mock.calls[0]!
  const sent = JSON.parse(options!.body as string)
  expect(sent.distance).toBe(distance)
  expect(sent.start_date_local).toBe('2026-12-26T07:30:00')
})

it('sends the category again only for an imported workout', () => {
  expect(importedCategory({ externalId: '12', category: 'RACE_A' })).toBe('RACE_A')
  expect(importedCategory({ externalId: 'adhoc-1', category: 'RACE_A' })).toBeUndefined()
})

it('says that an event is gone only when Intervals.icu does', async () => {
  answer({ id: 12, name: 'Race' })
  expect(await fetchIntervalsEvent(integration, '12')).toMatchObject({ name: 'Race' })

  answer({ error: 'Event not found' }, 404)
  expect(await fetchIntervalsEvent(integration, '12')).toBeNull()

  answer({ error: 'down' }, 503)
  await expect(fetchIntervalsEvent(integration, '12')).rejects.toThrow('503')

  answer({})
  await expect(fetchIntervalsEvent(integration, '12')).rejects.toThrow('no usable event')
})
