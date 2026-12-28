import { describe, expect, it, vi, afterEach } from 'vitest'
import {
  resolveSimulationStartTime,
  resolveStartingGlycogenPercentage,
  resolveWorkoutDurationMin,
  resolveWorkoutIntensity
} from '../../../../../server/utils/nutrition-domain/metabolic-simulation'

describe('resolveWorkoutDurationMin', () => {
  it('prefers durationSec, the canonical field on both workout models', () => {
    const workout = { durationSec: 3600, duration: 7200, plannedDuration: 10800 }
    expect(resolveWorkoutDurationMin(workout)).toBe(60)
  })

  it('falls back through duration and plannedDuration in order', () => {
    expect(resolveWorkoutDurationMin({ duration: 1800 })).toBe(30)
    expect(resolveWorkoutDurationMin({ plannedDuration: 900 })).toBe(15)
  })

  it('keeps an explicit zero', () => {
    expect(resolveWorkoutDurationMin({ durationSec: 0 })).toBe(0)
    expect(resolveWorkoutDurationMin({ durationSec: 0, plannedDuration: 900 })).toBe(15)
  })

  it('defaults to one hour when nothing is set', () => {
    expect(resolveWorkoutDurationMin({})).toBe(60)
  })
})

describe('resolveWorkoutIntensity', () => {
  it('prefers workIntensity, the canonical field on PlannedWorkout', () => {
    const workout = { workIntensity: 0.9, intensityFactor: 0.6, intensity: 0.3 }
    expect(resolveWorkoutIntensity(workout)).toBe(0.9)
  })

  it('falls back through intensityFactor and intensity in order', () => {
    expect(resolveWorkoutIntensity({ intensityFactor: 0.55 })).toBe(0.55)
    expect(resolveWorkoutIntensity({ intensity: 0.72 })).toBe(0.72)
  })

  it('defaults to an easy session when nothing is set, as the fueling plan does', () => {
    expect(resolveWorkoutIntensity({})).toBe(0.6)
  })
})

describe('resolveStartingGlycogenPercentage', () => {
  it('uses an explicit value as-is, including an honest zero', () => {
    expect(resolveStartingGlycogenPercentage(0, 0.6)).toBe(0)
    expect(resolveStartingGlycogenPercentage(42, 0.6)).toBe(42)
  })

  it('floors a negative explicit value at 0 rather than going below empty', () => {
    expect(resolveStartingGlycogenPercentage(-15, 0.6)).toBe(0)
  })

  it('falls back to the metabolic floor when no value is supplied', () => {
    expect(resolveStartingGlycogenPercentage(undefined, 0.6)).toBe(60)
  })

  it('falls back to the metabolic floor for a non-finite value instead of propagating NaN', () => {
    expect(resolveStartingGlycogenPercentage(NaN, 0.6)).toBe(60)
  })
})

describe('resolveSimulationStartTime', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads the calendar day straight off a Date without reinterpreting it through the timezone', () => {
    // Nutrition/workout `date` columns are `@db.Date` and arrive as a UTC-midnight instant that
    // already encodes the intended calendar day - reinterpreting that instant through a non-UTC
    // timezone would shift the day key by one.
    const { dateStr } = resolveSimulationStartTime(
      new Date('2026-07-22T00:00:00.000Z'),
      'America/New_York'
    )
    expect(dateStr).toBe('2026-07-22')
  })

  it("anchors the no-date fallback to the caller's timezone, not the server's UTC clock", () => {
    // Previously this fallback read `new Date().toISOString()`, i.e. the UTC calendar day, even
    // though a timezone was available and used everywhere else in the same calculation.
    vi.useFakeTimers()
    // 23:30 UTC on the 21st is already the 22nd in a UTC+2 zone.
    vi.setSystemTime(new Date('2026-07-21T23:30:00.000Z'))

    const { dateStr } = resolveSimulationStartTime(undefined, 'Europe/Berlin')
    expect(dateStr).toBe('2026-07-22')
  })
})
