import { expect, it } from 'vitest'
import { localTimeInstant } from '../../../app/utils/local-time'

const at = (day: string, time: string, zone: string) =>
  localTimeInstant(day, time, zone)?.toISOString() ?? null

it('gives the moment of an ordinary local time', () => {
  expect(at('2026-12-25', '07:00', 'Pacific/Auckland')).toBe('2026-12-24T18:00:00.000Z')
  expect(at('2026-01-14', '00:00:00', 'UTC')).toBe('2026-01-14T00:00:00.000Z')
})

it.each([
  ['America/New_York', '2026-03-08', '02:30'],
  ['Europe/Budapest', '2026-03-29', '02:30'],
  ['Pacific/Auckland', '2026-09-27', '02:30'],
  ['Australia/Lord_Howe', '2026-10-04', '02:15']
])('has none for a time %s skips', (zone, day, time) => {
  expect(at(day, time, zone)).toBeNull()
})

it.each([
  ['America/New_York', '2026-11-01', '01:30', '2026-11-01T05:30:00.000Z'],
  ['Europe/Budapest', '2026-10-25', '02:30', '2026-10-25T00:30:00.000Z'],
  ['Pacific/Auckland', '2026-04-05', '02:30', '2026-04-04T13:30:00.000Z'],
  ['Australia/Lord_Howe', '2026-04-05', '01:45', '2026-04-04T14:45:00.000Z']
])('takes the first of a repeated time in %s', (zone, day, time, expected) => {
  expect(at(day, time, zone)).toBe(expected)
})
