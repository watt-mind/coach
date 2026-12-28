import { expect, it } from 'vitest'
import {
  plannedPowerZone,
  plannedZoneSeconds
} from '../../../../app/components/activities/plannedZoneSeconds'
it('counts repeated blocks and repeated steps, excluding skipped plans', () => {
  const structuredWorkout = {
    steps: [
      {
        reps: 3,
        steps: [
          { repeat: 2, durationSeconds: 30, power: { value: 1 } },
          { duration: 60, power: { range: { start: 0.4, end: 0.6 } } }
        ]
      }
    ]
  }
  expect(
    plannedZoneSeconds(
      [{ structuredWorkout }, { status: 'skipped', structuredWorkout }],
      200,
      (w) => (w >= 180 ? 1 : 0)
    )
  ).toEqual([180, 180, 0, 0, 0, 0, 0, 0])
})

it('counts fractional FTP targets and clamps planned power at both limits', () => {
  const zones = [
    { min: 138, max: 187 },
    { min: 188, max: 225 }
  ]
  const steps = [0.4, 0.749, 0.75, 1.1].map((value, index) => ({
    durationSeconds: 10 * (index + 1),
    power: { value }
  }))
  const totals = plannedZoneSeconds([{ structuredWorkout: { steps } }], 250, (watts) =>
    plannedPowerZone(watts, zones)
  )
  expect(totals).toEqual([30, 70, 0, 0, 0, 0, 0, 0])
  expect(plannedPowerZone(187.5, [])).toBe(-1)
})

it('resolves watts, zone numbers and FTP fractions in the units of each step', () => {
  const zones = [
    { min: 0, max: 187 },
    { min: 188, max: 225 },
    { min: 226, max: 2000 }
  ]
  const steps = [
    { duration: 60, power: { value: 180, units: 'W' } },
    { duration: 30, power: { range: { start: 190, end: 210 }, units: 'watts' } },
    { duration: 10, power: { value: 1, units: 'power_zone' } },
    { duration: 15, power: { value: 80, units: '%ftp' } },
    { duration: 20, power: { value: 0.72, units: '%' } },
    { duration: 25, power: { value: 1 } },
    { duration: 30, power: { value: 210, units: 'w', unresolved: true } },
    { duration: 90, heartRate: { value: 145, units: 'bpm' }, pace: { value: 4, units: 'm/s' } }
  ]
  const totals = (ftp?: number) =>
    plannedZoneSeconds(
      [{ structuredWorkout: { steps } }],
      ftp,
      (w) => plannedPowerZone(w, zones),
      zones
    )
  expect(totals(250)).toEqual([90, 45, 25, 0, 0, 0, 0, 0])
  expect(totals()).toEqual([70, 30, 0, 0, 0, 0, 0, 0])
})

it('reads the other spellings of percent and zone, and falls back to the value', () => {
  const zones = [
    { min: 0, max: 187 },
    { min: 188, max: 225 },
    { min: 226, max: 2000 }
  ]
  const zoneOf = (power: any) =>
    plannedZoneSeconds(
      [{ structuredWorkout: { steps: [{ duration: 60, power }] } }],
      250,
      (w) => plannedPowerZone(w, zones),
      zones
    ).indexOf(60)
  for (const units of ['percent', 'pct', '% FTP', '% of FTP', 'relative', 'percent ftp']) {
    expect(zoneOf({ value: 80, units })).toBe(1)
  }
  expect(zoneOf({ value: 2, units: 'Z2' })).toBe(1)
  expect(zoneOf({ value: 200, range: { start: null, end: null }, units: 'w' })).toBe(1)
})

it('reads older targets as the workout detail does', () => {
  const steps = [
    { durationSeconds: 1200, power: { value: 200 } },
    { durationSeconds: 600, power: 200 },
    { reps: 2, power: { value: 200 }, steps: [{ durationSeconds: 300 }] }
  ]
  expect(
    plannedZoneSeconds([{ structuredWorkout: { steps } }], 250, (w) => (w === 200 ? 1 : 2))
  ).toEqual([0, 2400, 0, 0, 0, 0, 0, 0])
})

it('reads a percentage whose unit is stored as `unit`', () => {
  const steps = [{ durationSeconds: 600, power: { value: 85, unit: '%' } }]
  const seen: number[] = []
  plannedZoneSeconds([{ structuredWorkout: { steps } }], 200, (watts) => seen.push(watts))
  expect(seen).toEqual([170])
})
