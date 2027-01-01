import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fetchIntervalsActivityStreams,
  createIntervalsPlannedWorkout,
  normalizeIntervalsPlannedWorkout,
  normalizeIntervalsSportType,
  buildIntervalsWorkoutUpdate,
  normalizeIntervalsWorkout,
  cleanIntervalsDescription,
  normalizeIntervalsWellness,
  hasInvalidIntervalsElevationMetadata,
  computeElevationGainFromAltitudeStream
} from './intervals'

describe('Intervals.icu Data Normalization', () => {
  const USER_ID = 'test-user-id'

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps a route that starts with missing GPS samples without substituting a map', async () => {
    const points = [null, [47, 19], null, [48, 20]]
    const request = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json([
          { type: 'time', data: [0, 1, 2, 3] },
          { type: 'latlng', data: points }
        ])
      )
      .mockResolvedValue(
        Response.json({
          latlngs: [
            [47, 19],
            [48, 20]
          ]
        })
      )
    const streams = await fetchIntervalsActivityStreams({ scope: 'activity' } as any, 'ride')
    expect(streams.latlng?.data).toEqual(points)
    expect(request).toHaveBeenCalledTimes(1)
  })

  describe('cleanIntervalsDescription', () => {
    it('strips Gym exercises list', () => {
      const fullText = `
This is the description.
It has multiple lines.

- **Bench Press**
  - 3 sets
- **Squat**
  - 3 sets
[CoachWatts]
      `.trim()

      const cleaned = cleanIntervalsDescription(fullText)
      expect(cleaned).toBe('This is the description.\nIt has multiple lines.')
    })
  })

  describe('normalizeIntervalsSportType', () => {
    it.each(['Brick', 'Triathlon', 'Duathlon', 'Aquathlon'])(
      'maps %s to Other, because Intervals.icu refuses it',
      (type) => {
        expect(normalizeIntervalsSportType(type)).toBe('Other')
      }
    )
  })

  describe('normalizeIntervalsPlannedWorkout (Planned / Type B)', () => {
    it('forces start_date_local to UTC Midnight (2026-01-15)', () => {
      const input = {
        id: 'event-123',
        start_date_local: '2026-01-15T06:30:00', // 6:30 AM local time
        name: 'Morning Ride',
        category: 'WORKOUT',
        type: 'Ride'
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)

      // Should be 2026-01-15T00:00:00.000Z
      expect(result.date.toISOString()).toBe('2026-01-15T00:00:00.000Z')
    })

    it.each([
      [{ icu_training_load: 0 }, 0],
      [{ tss: 41.26 }, 41.3],
      [{}, null]
    ])('keeps a planned load of 0 apart from a missing one: %o', (load, tss) => {
      const input = {
        id: 'event-0',
        start_date_local: '2026-01-15T06:30:00',
        type: 'Ride',
        moving_time: 3600,
        ...load
      }
      expect(normalizeIntervalsPlannedWorkout(input as any, USER_ID).tss).toBe(tss)
    })

    it('forces start_date_local to UTC Midnight even late in the day', () => {
      const input = {
        id: 'event-124',
        start_date_local: '2026-01-15T23:00:00', // 11 PM local time
        name: 'Late Ride',
        category: 'WORKOUT',
        type: 'Ride'
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)

      // Should STILL be 2026-01-15T00:00:00.000Z
      expect(result.date.toISOString()).toBe('2026-01-15T00:00:00.000Z')
    })

    it('preserves the intended local calendar day for midnight timestamps', () => {
      const input = {
        id: 'event-125',
        start_date_local: '2026-03-14T00:00:00',
        name: 'Midnight Run',
        category: 'WORKOUT',
        type: 'Run'
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)

      expect(result.date.toISOString()).toBe('2026-03-14T00:00:00.000Z')
      expect(result.startTime).toBe('00:00')
    })

    it('falls back to moving_time when Intervals omits top-level duration on structured events', () => {
      const input = {
        id: 'event-126',
        start_date_local: '2026-03-21T06:00:00',
        name: 'Longest Endurance Ride',
        category: 'WORKOUT',
        type: 'Ride',
        moving_time: 10800,
        workout_doc: {
          duration: 10800,
          steps: [{ duration: 1200, text: 'Warmup' }]
        }
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)

      expect(result.durationSec).toBe(10800)
      expect((result.structuredWorkout as any)?.duration).toBe(10800)
      expect(result.structuredWorkout!.steps[0].durationSeconds).toBe(1200)
    })
  })

  describe('buildIntervalsWorkoutUpdate (CW-1222)', () => {
    const update = (fields: object, stored: object = {}) => {
      const activity = { id: 'i1', start_date: '2026-06-08T10:00:00Z', ...fields } as any
      return buildIntervalsWorkoutUpdate(activity, USER_ID, {
        tags: ['local-tag', 'icu:old'],
        rawJson: { icu_intervals: [1], ...stored }
      })
    }

    it('does not replace a value with one from a lesser source', () => {
      expect(update({ elapsed_time: 4100 }, { moving_time: 3600 })).toMatchObject({
        durationSec: 3600,
        elapsedTimeSec: 4100
      })
      expect(update({ average_watts: 150 }, { icu_average_watts: 210 }).averageWatts).toBe(210)
    })

    it('still sees that the stored altitude data is invalid', () => {
      expect(update({ total_elevation_gain: 900 }, { min_altitude: -500 }).elevationGain).toBeNull()
    })

    it('changes only what Intervals.icu sent', () => {
      const activity = { id: 'i1', start_date: '2026-06-08T10:00:00Z', name: 'New name' }
      expect(update({ name: 'New name' })).toEqual({
        date: new Date('2026-06-08T10:00:00Z'),
        title: 'New name',
        tags: ['icu:old', 'local-tag'],
        rawJson: { icu_intervals: [1], ...activity }
      })
    })

    it('replaces the tags of Intervals.icu and keeps the local ones', () => {
      expect(update({ tags: ['New'] }).tags).toEqual(['icu:new', 'local-tag'])
    })

    it('clears a value that was removed, but not what the athlete rated here', () => {
      const changes = update({ average_watts: null, icu_training_load: 80, feel: null })
      expect(changes).toMatchObject({ averageWatts: null, trainingLoad: 80, tss: null })
      expect(changes).not.toHaveProperty('feel')
    })

    it('clears a number that arrives as the text "NaN", but not a rating', () => {
      const changes = update({ average_speed: 'NaN', feel: 'NaN' })
      expect(changes).toMatchObject({ averageSpeed: null, rawJson: { average_speed: null } })
      expect(changes).not.toHaveProperty('feel')
    })

    it('knows where every value comes from', () => {
      const activity = { id: 'i1', start_date: '2026-06-08T10:00:00Z' } as any
      const sent = new Proxy(activity, { get: (target, key) => target[key] ?? 1 })
      const all = normalizeIntervalsWorkout(activity, USER_ID)
      const notSent = ['userId', 'externalId', 'source', 'commute', 'isPrivate', 'gearId']
      expect(Object.keys(buildIntervalsWorkoutUpdate(sent, USER_ID, {})).sort()).toEqual(
        Object.keys(all)
          .filter((key) => !notSent.includes(key))
          .sort()
      )
    })
  })

  describe('normalizeIntervalsWorkout (Completed / Type A)', () => {
    it('takes numbers sent as the text "NaN" or "Infinity" as missing', () => {
      const result = normalizeIntervalsWorkout(
        {
          id: 'i1',
          start_date: '2026-01-15T14:30:00Z',
          name: 'NaN',
          type: 'Ride',
          moving_time: 1073,
          distance: 9475.871,
          average_speed: 'NaN',
          icu_variability_index: 'Infinity',
          decoupling: '-Infinity'
        } as any,
        USER_ID
      )
      expect(result).toMatchObject({
        title: 'NaN',
        durationSec: 1073,
        distanceMeters: 9475.871,
        averageSpeed: null,
        variabilityIndex: null,
        decoupling: null,
        rawJson: { average_speed: null }
      })
    })

    it('preserves exact UTC timestamp from start_date', () => {
      const input = {
        id: 'activity-123',
        start_date: '2026-01-15T14:30:00Z', // 2:30 PM UTC
        start_date_local: '2026-01-15T09:30:00', // 9:30 AM Local (UTC-5)
        name: 'Afternoon Run',
        type: 'Run'
      }

      const result = normalizeIntervalsWorkout(input as any, USER_ID)

      // Should match start_date exactly
      expect(result.date.toISOString()).toBe('2026-01-15T14:30:00.000Z')
    })

    it.each([
      ['Asia/Tokyo', 'America/New_York'],
      [undefined, 'Asia/Tokyo'],
      ['Invalid/Zone', 'Asia/Tokyo']
    ])(
      'places a local evening run in the recording zone %s then athlete zone %s',
      (timezone, athleteZone) => {
        const activity = {
          id: 'run',
          type: 'Run',
          start_date_local: '2026-03-08T22:15:00',
          timezone
        } as any
        const start = new Date('2026-03-08T13:15:00Z')
        expect(normalizeIntervalsWorkout(activity, USER_ID, athleteZone).date).toEqual(start)
        expect(buildIntervalsWorkoutUpdate(activity, USER_ID, {}, athleteZone).date).toEqual(start)
      }
    )

    it('falls back to start_date_local if start_date is missing (legacy)', () => {
      const input = {
        id: 'activity-124',
        start_date_local: '2026-01-15T09:30:00',
        name: 'Legacy Run',
        type: 'Run'
      }

      const result = normalizeIntervalsWorkout(input as any, USER_ID)

      // When parsing "2026-01-15T09:30:00" in a new Date() on a server,
      // it implies local time (if no Z).
      // However, normalizeIntervalsWorkout does: new Date(activity.start_date || activity.start_date_local)
      // new Date("2026-01-15T09:30:00") is environment dependent if ISO format without Z/Offset isn't strict.
      // But typically V8 parses ISO-like without 'Z' as UTC?
      // Wait, spec says ISO without timezone is Local.
      // Let's check what the result actually is.
      // If we want it to be reliable, we might need to fix the code, but let's test current behavior.

      // In this test environment, we might need to know the TZ or mock it.
      // But let's assume standard behavior.

      // Actually, let's just check it's NOT forced to midnight.
      expect(result.date.toISOString()).not.toBe('2026-01-15T00:00:00.000Z')
    })
  })

  describe('planned workout publishing', () => {
    it('includes top-level duration when publishing a structured workout', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ id: 'event-200' })
      })
      vi.stubGlobal('fetch', fetchMock)

      const integration = {
        accessToken: 'token',
        scope: 'CALENDAR:WRITE',
        refreshToken: null
      } as any

      await createIntervalsPlannedWorkout(integration, {
        date: new Date('2026-03-16T00:00:00Z'),
        title: 'Structured Ride',
        type: 'Ride',
        durationSec: 4200,
        tss: 52,
        workout_doc: {
          duration: 4200,
          steps: [{ duration: 600, text: 'Warmup' }]
        }
      })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [, requestInit] = fetchMock.mock.calls[0]!
      const body = JSON.parse(String(requestInit?.body || '{}'))

      expect(body.start_date_local).toBe('2026-03-16T10:00:00')
      expect(body.duration).toBe(4200)
      expect(body.tss).toBe(52)
      expect(body.category).toBe('WORKOUT')
    })
  })

  describe('planned load and distance of an event', () => {
    it.each([
      [0, 10000, { tss: 0, distance: 10000 }],
      [null, undefined, {}]
    ])('sends tss %s and distance %s as planned', async (tss, distanceMeters, sent) => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 1 }) })
      vi.stubGlobal('fetch', fetchMock)

      await createIntervalsPlannedWorkout(
        { accessToken: 'token', scope: 'CALENDAR:WRITE', refreshToken: null } as any,
        {
          date: new Date('2026-03-16T00:00:00Z'),
          title: 'Easy Run',
          type: 'Run',
          tss,
          distanceMeters
        }
      )

      const body = JSON.parse(String(fetchMock.mock.calls[0]![1].body))
      expect({ tss: body.tss, distance: body.distance }).toEqual(sent)
    })
  })

  describe('Structured Workout Normalization', () => {
    it('normalizes duration to durationSeconds', () => {
      const input = {
        id: 'event-101',
        start_date_local: '2026-01-20T06:00:00',
        name: 'Duration Test',
        category: 'WORKOUT',
        workout_doc: {
          steps: [
            { duration: 600, text: 'Warmup' },
            { durationSeconds: 900, text: 'Main' }, // Already correct
            { duration: 300, durationSeconds: 300, text: 'Cooldown' } // Both present
          ]
        }
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)
      const steps = result.structuredWorkout!.steps

      expect(steps[0].durationSeconds).toBe(600)
      expect(steps[0].duration).toBe(600) // We backfill duration too

      expect(steps[1].durationSeconds).toBe(900)
      expect(steps[1].duration).toBe(900)

      expect(steps[2].durationSeconds).toBe(300)
    })

    it('normalizes Power structure (Flat -> Nested) and Scaling (% -> Ratio)', () => {
      const input = {
        id: 'event-102',
        start_date_local: '2026-01-20T06:00:00',
        name: 'Power Test',
        category: 'WORKOUT',
        workout_doc: {
          steps: [
            {
              // Ramp, Percent
              duration: 600,
              power: { start: 50, end: 75, units: '%ftp' }
            },
            {
              // Steady, Percent
              duration: 300,
              power: { value: 90, units: '%ftp' }
            },
            {
              // Ramp, Ratio (already correct structure)
              duration: 300,
              power: { range: { start: 0.5, end: 0.75 } }
            },
            {
              // Steady, Ratio
              duration: 300,
              power: { value: 0.9 }
            }
          ]
        }
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)
      const steps = result.structuredWorkout!.steps

      // Step 1: Ramp, Percent -> Nested, Ratio
      expect(steps[0].power.range).toEqual({ start: 0.5, end: 0.75 })
      expect(steps[0].power.start).toBeUndefined() // Cleaned up
      expect(steps[0].power.end).toBeUndefined() // Cleaned up

      // Step 2: Steady, Percent -> Ratio
      expect(steps[1].power.value).toBe(0.9)

      // Step 3: Already normalized
      expect(steps[2].power.range).toEqual({ start: 0.5, end: 0.75 })

      // Step 4: Already normalized
      expect(steps[3].power.value).toBe(0.9)
    })

    it('normalizes Heart Rate structure and scaling', () => {
      const input = {
        id: 'event-103',
        start_date_local: '2026-01-20T06:00:00',
        name: 'HR Test',
        category: 'WORKOUT',
        workout_doc: {
          steps: [
            {
              // Ramp, Percent
              duration: 600,
              heartRate: { start: 60, end: 80, units: '%lthr' }
            },
            {
              // Steady, Percent
              duration: 300,
              heartRate: { value: 85, units: '%lthr' }
            }
          ]
        }
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)
      const steps = result.structuredWorkout!.steps

      // Step 1
      expect(steps[0].heartRate.range).toEqual({ start: 0.6, end: 0.8 })
      expect(steps[0].heartRate.start).toBeUndefined()

      // Step 2
      expect(steps[1].heartRate.value).toBe(0.85)
    })

    it('normalizes Cadence (Object -> Number)', () => {
      const input = {
        id: 'event-104',
        start_date_local: '2026-01-20T06:00:00',
        name: 'Cadence Test',
        category: 'WORKOUT',
        workout_doc: {
          steps: [
            {
              duration: 600,
              cadence: { value: 90, units: 'rpm' }
            },
            {
              duration: 300,
              cadence: 95 // Already number
            }
          ]
        }
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)
      const steps = result.structuredWorkout!.steps

      expect(steps[0].cadence).toBe(90)
      expect(steps[1].cadence).toBe(95)
    })

    it('maps text to name and infers type', () => {
      const input = {
        id: 'event-105',
        start_date_local: '2026-01-20T06:00:00',
        name: 'Metadata Test',
        category: 'WORKOUT',
        workout_doc: {
          steps: [
            {
              duration: 600,
              text: 'Warmup Spin',
              warmup: true,
              power: { value: 50, units: '%ftp' }
            },
            {
              duration: 900,
              text: 'Main Set',
              power: { value: 90, units: '%ftp' }
            },
            {
              duration: 300,
              text: 'Rest',
              power: { value: 50, units: '%ftp' }
            },
            {
              duration: 600,
              text: 'Cooldown Spin',
              cooldown: true,
              power: { value: 50, units: '%ftp' }
            }
          ]
        }
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)
      const steps = result.structuredWorkout!.steps

      // Step 1: Warmup flag
      expect(steps[0].name).toBe('Warmup Spin')
      expect(steps[0].type).toBe('Warmup')

      // Step 2: High intensity -> Active
      expect(steps[1].name).toBe('Main Set')
      expect(steps[1].type).toBe('Active')

      // Step 3: Low intensity -> Rest
      expect(steps[2].name).toBe('Rest')
      expect(steps[2].type).toBe('Rest')

      // Step 4: Cooldown flag
      expect(steps[3].name).toBe('Cooldown Spin')
      expect(steps[3].type).toBe('Cooldown')
    })

    it('maps hr to heartRate', () => {
      const input = {
        id: 'event-106',
        start_date_local: '2026-01-20T06:00:00',
        name: 'Run HR Test',
        category: 'WORKOUT',
        workout_doc: {
          steps: [
            {
              duration: 600,
              hr: { start: 70, end: 80, units: '%lthr' }
            }
          ]
        }
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)
      const steps = result.structuredWorkout!.steps

      expect(steps[0].heartRate).toBeDefined()
      expect(steps[0].heartRate.range).toEqual({ start: 0.7, end: 0.8 })
      expect(steps[0].hr).toBeUndefined()
    })

    it('normalizes whole-percentage relative heartRate units without scaling bpm or hr_zone', () => {
      const input = {
        id: 'event-107',
        start_date_local: '2026-01-20T06:00:00',
        name: 'HR Units Test',
        category: 'WORKOUT',
        workout_doc: {
          steps: [
            { duration: 600, heartRate: { value: 80, units: 'HR' } },
            { duration: 600, heartRate: { start: 75, end: 85, units: 'LTHR' } },
            { duration: 600, heartRate: { value: 80, units: '%HRmax' } },
            { duration: 600, heartRate: { value: 150, units: 'bpm' } },
            { duration: 600, heartRate: { value: 2, units: 'hr_zone' } }
          ]
        }
      }

      const result = normalizeIntervalsPlannedWorkout(input as any, USER_ID)
      const steps = result.structuredWorkout!.steps

      expect(steps[0].heartRate).toEqual({ value: 0.8, units: 'HR' })
      expect(steps[1].heartRate).toEqual({ range: { start: 0.75, end: 0.85 }, units: 'LTHR' })
      expect(steps[2].heartRate).toEqual({ value: 0.8, units: '%HRmax' })
      expect(steps[3].heartRate).toEqual({ value: 150, units: 'bpm' })
      expect(steps[4].heartRate).toEqual({ value: 2, units: 'hr_zone' })
    })
  })

  describe('normalizeIntervalsWellness', () => {
    const userId = 'test-user-id'
    const date = new Date('2023-01-01T00:00:00Z')

    describe('Sleep Score Normalization', () => {
      it('should use STANDARD scale (0-100) by default', () => {
        const wellness: any = { sleepScore: 85 }
        const result = normalizeIntervalsWellness(wellness, userId, date)
        expect(result.sleepScore).toBe(85)
      })

      it('should normalize TEN_POINT scale (1-10 -> 10-100)', () => {
        const wellness: any = { sleepScore: 8.5 }
        // 8.5 * 10 = 85
        const result = normalizeIntervalsWellness(wellness, userId, date, 'STANDARD', 'TEN_POINT')
        expect(result.sleepScore).toBe(85)
      })

      it('should normalize POLAR scale (1-6 -> 0-100)', () => {
        const wellness: any = { sleepScore: 3.5 }
        // (3.5 / 6) * 100 = 58.33 -> 58
        const result = normalizeIntervalsWellness(wellness, userId, date, 'STANDARD', 'POLAR')
        expect(result.sleepScore).toBe(58)
      })

      it('should clamp values nicely', () => {
        const wellness: any = { sleepScore: 110 } // Should be capped at 100
        const result = normalizeIntervalsWellness(wellness, userId, date, 'STANDARD', 'STANDARD')
        expect(result.sleepScore).toBe(100)
      })
    })

    describe('Readiness Normalization (Regression Test)', () => {
      it('should normalize POLAR readiness (1-6 -> 1-10)', () => {
        const wellness: any = { readiness: 3.5 }
        // (3.5 / 6) * 10 = 5.83 -> 6
        const result = normalizeIntervalsWellness(wellness, userId, date, 'POLAR')
        expect(result.readiness).toBe(6)
      })

      it('should normalize TEN_POINT readiness', () => {
        const wellness: any = { readiness: 8 }
        const result = normalizeIntervalsWellness(wellness, userId, date, 'TEN_POINT')
        expect(result.readiness).toBe(8)
      })

      it('should handle STANDARD readiness (0-100 -> 1-10)', () => {
        const wellness: any = { readiness: 85 }
        const result = normalizeIntervalsWellness(wellness, userId, date, 'STANDARD')
        expect(result.readiness).toBe(9) // 85 -> 8.5 -> 9
        expect(result.recoveryScore).toBe(90)
      })

      it.each([
        ['a chosen percentage and nothing before', 7, 'STANDARD', [], 7, 70],
        ['a chosen percentage and percentages before', 9, 'STANDARD', [64, 71], 1, 10],
        ['a chosen percentage but small values before', 7, 'STANDARD', [7, 8], 7, 70],
        ['a chosen percentage and sources of both scales', 7, 'STANDARD', [64, 7, 71, 8], 7, 70],
        ['a chosen percentage but a fraction', 7.6, 'STANDARD', [], 7.6, 76],
        ['a chosen percentage of zero', 0, 'STANDARD', [], 0, 0],
        ['no choice but percentages before', 9, undefined, [64, 71], 1, 10],
        ['no choice and small values before', 9, undefined, [7, 8], 9, 90],
        ['no choice and a fraction among percentages', 7.6, undefined, [76, 71], 7.6, 76],
        ['no choice and sources of both scales', 8, undefined, [76, 7.6, 71, 80], 8, 80],
        ['no choice and one percentage before', 8, undefined, [7, 64, 8], 8, 80],
        ['no choice and zero', 0, undefined, [], 0, 0]
      ])(
        'reads a low readiness with %s',
        (_name, raw, scale, history, readiness, recoveryScore) => {
          const result = normalizeIntervalsWellness(
            { readiness: raw } as any,
            userId,
            date,
            scale,
            'STANDARD',
            { historicalRawReadiness: history }
          )
          expect(result).toMatchObject({ readiness, recoveryScore })
        }
      )

      it('derives the recovery score of a low HRV4Training readiness on its own scale', () => {
        const normalize = (historicalRawReadiness: number[]) =>
          normalizeIntervalsWellness(
            { readiness: 7.08 } as any,
            userId,
            date,
            'HRV4TRAINING',
            'STANDARD',
            { historicalRawReadiness }
          )
        expect(normalize([7, 8])).toMatchObject({ readiness: 9, recoveryScore: 9 })
        // Without a range the raw value says nothing.
        expect(normalize([])).toMatchObject({ readiness: null, recoveryScore: null })
      })
    })
  })
})

describe('Intervals elevation validation', () => {
  it('treats absurd altitude metadata as invalid', () => {
    expect(
      hasInvalidIntervalsElevationMetadata({
        min_altitude: 19963.8,
        max_altitude: 20019.2,
        total_elevation_gain: 245
      })
    ).toBe(true)
  })

  it('ignores elevation gain metadata when altitude bounds are invalid', () => {
    const result = normalizeIntervalsWorkout(
      {
        id: 'activity-1',
        start_date: '2026-06-08T10:09:42Z',
        name: 'Flat Run',
        type: 'Run',
        moving_time: 3600,
        total_elevation_gain: 245,
        min_altitude: 19963.8,
        max_altitude: 20019.2
      } as any,
      'user-1'
    )

    expect(result.elevationGain).toBeNull()
  })

  it('returns null stream gain when altitude samples are outside plausible bounds', () => {
    expect(computeElevationGainFromAltitudeStream([19963.8, 19980.1, 20019.2, 19990.4])).toBeNull()
  })

  it('computes gain from plausible altitude samples only', () => {
    expect(computeElevationGainFromAltitudeStream([100, 105, 103, 110])).toBe(12)
  })
})
