import { FitWriter } from '@markw65/fit-file-writer'
import { describe, expect, it } from 'vitest'
import {
  completeFitSession,
  extractFitExtrasMeta,
  extractFitStreams,
  normalizeFitSession,
  parseFitFile,
  reconstructSessionFromRecords,
  splitFitSessions
} from '../../../../server/utils/fit'
import { findPauses, toActiveTimes, withSessionStarts } from '../../../../server/utils/fit-clock'
import { averageOverTime } from '../../../../server/utils/time-weighting'
import { calculateLapSplits } from '../../../../server/utils/pacing'
import { getLapMetricValues } from '../../../../server/utils/analytics/lap-metrics'
import { calculateZoneSeconds } from '../../../../server/utils/training-metrics'
import { measuredPower } from '../../../../shared/power-gaps'

const start = Date.parse('2024-01-10T06:00:00.000Z')
const at = (second: number) => new Date(start + second * 1000)
const record = (second: number, values: object = {}) => ({
  timestamp: at(second),
  elapsed_time: second,
  ...values
})
const file = (values: object) =>
  ({ sessions: [], laps: [], records: [], events: [], device_infos: [], ...values }) as any
const complete = (fitData: any) => {
  const { session, fitData: part } = splitFitSessions(fitData)[0]!
  const { powerReadings } = extractFitExtrasMeta(part)
  return normalizeFitSession(
    completeFitSession(session, part, extractFitStreams(part.records), powerReadings),
    'user',
    'a.fit'
  )
}
const pause = [
  { event: 'timer', event_type: 'start', timestamp: at(0) },
  { event: 'timer', event_type: 'stop_all', timestamp: at(300) },
  { event: 'timer', event_type: 'start', timestamp: at(900) },
  { event: 'timer', event_type: 'stop_all', timestamp: at(1200) }
]

describe('a session that lacks values', () => {
  it('takes its start, duration and distance from the records', () => {
    const records = [
      ...Array.from({ length: 300 }, (_, i) => record(i, { heart_rate: 140, distance: i * 10 })),
      record(300, { heart_rate: 140 })
    ]
    expect(complete(file({ sessions: [{ sport: 'cycling' }], records }))).toMatchObject({
      date: at(0),
      durationSec: 300,
      distanceMeters: 2990,
      averageHr: 140
    })
  })

  it('starts where its first lap and its elapsed time say, before the first sample', () => {
    const session = { sport: 'cycling', timestamp: at(1740), total_elapsed_time: 1800 }
    const records = [record(60), record(1740)]
    const startOf = (values: object, lapStart = -60) =>
      withSessionStarts(
        file({
          sessions: [{ ...session, ...values }],
          laps: [{ start_time: at(lapStart) }],
          records
        })
      ).sessions[0].start_time
    expect(startOf({})).toEqual(at(-60))
    // One of them alone is no proof
    expect(startOf({ total_elapsed_time: undefined, total_timer_time: 1800 })).toEqual(at(60))
    expect(startOf({}, -600)).toEqual(at(60))
  })

  it('has the distance of the lengths of a pool swim without any other', () => {
    const session = {
      start_time: at(0),
      sport: 'swimming',
      total_elapsed_time: 1000,
      pool_length: 25
    }
    const lengths = Array.from({ length: 50 }, (_, i) => ({
      start_time: at(i * 20),
      length_type: i % 5 === 4 ? 'idle' : 'active'
    }))
    expect(complete(file({ sessions: [session], lengths })).distanceMeters).toBe(1000)
    expect(
      complete(file({ sessions: [{ ...session, total_distance: 975 }], lengths })).distanceMeters
    ).toBe(975)
    // Only its own lengths in a file with two swims
    const second = { ...session, start_time: at(500) }
    const parts = splitFitSessions(
      file({ sessions: [{ ...session, total_elapsed_time: 500 }, second], lengths })
    )
    expect(
      parts.map(
        ({ session, fitData }) =>
          completeFitSession(session, fitData, extractFitStreams([]), null).total_distance
      )
    ).toEqual([500, 500])
  })

  it('has the elapsed time without the pauses where the timer is missing', () => {
    const session = { start_time: at(0), sport: 'training', total_elapsed_time: 1800 }
    expect(complete(file({ sessions: [session] })).durationSec).toBe(1800)
    expect(complete(file({ sessions: [session], events: pause })).durationSec).toBe(1200)
  })

  it('keeps what it states, a distance of zero included', () => {
    const session = {
      start_time: at(0),
      total_timer_time: 50,
      total_distance: 0,
      avg_heart_rate: 99
    }
    const records = [record(0, { distance: 0 }), record(60, { distance: 90, heart_rate: 150 })]
    expect(complete(file({ sessions: [session], records }))).toMatchObject({
      durationSec: 50,
      distanceMeters: 0,
      averageHr: 99,
      maxHr: 150
    })
  })

  it('ignores times from before the clock of the device was set', () => {
    const records = [{ timestamp: new Date('1990-01-01T00:00:10Z') }, record(5), record(65)]
    expect(reconstructSessionFromRecords(records)).toMatchObject({
      start_time: at(5),
      total_timer_time: 65
    })
    expect(reconstructSessionFromRecords([{ heart_rate: 120 }])).toBeNull()
    expect(withSessionStarts(file({ sessions: [{}] })).sessions[0].start_time).toBeUndefined()
  })

  it('takes work, indoor riding and power statistics', () => {
    const session = { start_time: at(0), sport: 'cycling', total_timer_time: 3600 }
    const records = Array.from({ length: 3600 }, (_, i) => record(i, { power: 200, cadence: 90 }))
    expect(
      complete(
        file({
          sessions: [{ ...session, sub_sport: 'indoor_cycling', total_work: 720_000 }]
        })
      )
    ).toMatchObject({ kilojoules: 720, trainer: true })
    expect(complete(file({ sessions: [session], records }))).toMatchObject({
      averageWatts: 200,
      maxWatts: 200,
      normalizedPower: 200,
      kilojoules: 720,
      trainer: undefined
    })
    // A meter that was off for most of the ride says nothing about the whole.
    const partial = records.map((r, i) => (i < 600 ? r : { ...r, power: undefined }))
    expect(complete(file({ sessions: [session], records: partial })).averageWatts).toBeUndefined()
  })
})

describe('records from before the clock was set', () => {
  it('do not count towards the time of the recording', async () => {
    const writer = new FitWriter()
    const time = writer.time(at(0))
    writer.writeMessage('file_id', { type: 'activity', time_created: time }, null, true)
    for (const timestamp of [100, 101, time, time + 60]) {
      writer.writeMessage('record', { timestamp, heart_rate: 120 })
    }
    writer.writeMessage('session', { sport: 'cycling' }, null, true)
    const view = writer.finish()
    const { records, sessions } = await parseFitFile(
      Buffer.from(view.buffer, view.byteOffset, view.byteLength)
    )
    expect(extractFitStreams(records).time).toEqual([0, 60])
    // For the importers that don't split the file
    expect(sessions[0].start_time).toEqual(at(0))
    expect(reconstructSessionFromRecords(records)).toMatchObject({
      start_time: at(0),
      total_timer_time: 60
    })
  })
})

describe('averages over time', () => {
  it('count each reading for the time that it holds', () => {
    expect(averageOverTime([300, 0], [0, 5])).toBe(250)
    expect(averageOverTime([300, 0])).toBe(150)
    expect(averageOverTime([null, undefined], [0, 5])).toBeNull()
    // An hour of pause is no reading
    expect(averageOverTime([100, 200], [0, 3600])).toBe(150)
  })

  it('are used for a rebuilt session', () => {
    const records = [record(0, { power: 300 }), record(5, { power: 0 })]
    expect(reconstructSessionFromRecords(records)!.avg_power).toBe(250)
  })
})

describe('the active clock', () => {
  const records = Array.from({ length: 122 }, (_, i) =>
    i < 61
      ? record(i * 5, { distance: (i * 50) / 3 })
      : record(900 + (i - 61) * 5, { distance: 1000 + ((i - 61) * 50) / 3 })
  )
  const streams = extractFitStreams(records)

  it.each([
    ['the events of the timer', { records, events: pause }, undefined],
    ['the timer of the session', { records }, 600],
    ['the timer of the session next to a final stop', { records, events: pause.slice(3) }, 600]
  ])('leaves out a pause told by %s', (_name, data, timerSec) => {
    const active = toActiveTimes(streams.time, findPauses(data, timerSec))
    expect(active.at(-1)).toBe(600)
    expect(calculateLapSplits(streams.time, streams.distance, 1000, active)).toMatchObject([
      { time: 300, paceSeconds: 300, endTime: 300 },
      { time: 300, paceSeconds: 300, endTime: 1200 }
    ])
  })

  it('stands still during each pause, also for a clock that was set back', () => {
    const pauses = [
      { from: -5, to: 10 },
      { from: 20, to: 30 }
    ]
    expect(toActiveTimes([0, 10, 15, 25, 40, 12, 22], pauses)).toEqual([0, 0, 5, 10, 20, 2, 10])
  })

  it('still cuts the streams where a lap ended', () => {
    const active = toActiveTimes(streams.time, findPauses({ records, events: pause }))
    const lapSplits = calculateLapSplits(streams.time, streams.distance, 1000, active)
    lapSplits.push({ ...lapSplits[1]!, endTime: 1300 })
    const watts = records.map((_, i) => (i < 61 ? 100 : 200))
    expect(getLapMetricValues({ lapSplits, time: streams.time, watts }, 'avgPower')).toEqual([
      100,
      200,
      null
    ])
  })
})

describe('sessions of a multisport file', () => {
  const swim = {
    start_time: at(0),
    sport: 'swimming',
    total_elapsed_time: 100,
    total_distance: 100
  }
  const bike = { sport: 'cycling', total_elapsed_time: 200, total_distance: 1000 }

  it('are told apart when one lacks its start', () => {
    const records = [0, 50, 100, 200, 300].map((second) => record(second))
    const parts = splitFitSessions(file({ sessions: [swim, bike], records }))
    expect(parts.map(({ session }) => session.start_time)).toEqual([at(0), at(100)])
    expect(parts.map(({ fitData }) => fitData.records.length)).toEqual([2, 3])
    // The Garmin import finds its session by identity.
    expect(parts[0]!.session).toBe(swim)
  })

  it('are refused when nothing tells where one starts', () => {
    const sessions = [{ start_time: at(0), sport: 'swimming' }, { sport: 'cycling' }]
    expect(splitFitSessions(file({ sessions, records: [record(0)] }))).toEqual([])
  })

  it('keep the records after a pause', () => {
    const sessions = [
      { start_time: at(0), sport: 'cycling', total_timer_time: 600 },
      { start_time: at(1000), sport: 'running', total_timer_time: 600 }
    ]
    const records = [0, 300, 600, 900, 1000, 1700].map((second) => record(second))
    const parts = splitFitSessions(file({ sessions, records }))
    expect(parts.map(({ fitData }) => fitData.records.length)).toEqual([4, 2])
  })

  it('have a duration of their own when they state none', () => {
    const records = [0, 1000, 5000, 5600].map((second) => record(second, { timer_time: second }))
    const sessions = [
      { start_time: at(0), sport: 'cycling' },
      { start_time: at(5000), sport: 'running' }
    ]
    const [, run] = splitFitSessions(file({ sessions, records }))
    expect(
      completeFitSession(run!.session, run!.fitData, extractFitStreams(run!.fitData.records), null)
        .total_timer_time
    ).toBe(600)
  })

  it.each([
    ['counts on', [100, 600, 1100], [0, 500, 1000]],
    ['starts again', [0, 500, 1000], [0, 500, 1000]],
    ['starts again after a few meters', [5, 500, 1000], [5, 500, 1000]]
  ])('start at zero when the distance %s', (_name, distances, expected) => {
    const records = [
      record(0, { distance: 0 }),
      record(95, { distance: 90 }),
      ...distances.map((distance, i) => record(110 + i * 90, { distance }))
    ]
    const sessions = [swim, { ...bike, start_time: at(105) }]
    const [, ride] = splitFitSessions(file({ sessions, records }))
    expect(ride!.fitData.records.map((r) => r.distance)).toEqual(expected)
  })
})

describe('channels', () => {
  it('store the share of the right leg', () => {
    const balances = [
      { value: 48, right: true },
      { value: 52, right: false },
      { value: 47, right: true }
    ]
    expect(
      extractFitStreams(balances.map((left_right_balance, i) => record(i, { left_right_balance })))
        .leftRightBalance
    ).toEqual([48, 0, 47])
  })

  it('recognize pedalling when the speed stays at zero', () => {
    const still = [0, 1].map((i) => record(i, { speed: 0, cadence: 85, power: 200 }))
    expect(extractFitStreams(still).moving).toEqual([true, true])
    const noCadence = still.map((r) => ({ ...r, cadence: 0 }))
    expect(extractFitStreams(noCadence).moving).toEqual([true, true])
    const stopped = still.map((r, i) => ({ ...r, speed: i * 5 }))
    expect(extractFitStreams(stopped).moving).toEqual([false, true])
  })

  it('do not count an hour without power readings as an easy hour, but real zeros', () => {
    const records = Array.from({ length: 7200 }, (_, i) =>
      record(i, i < 3600 ? { power: i < 60 ? 0 : 200 } : { heart_rate: 120 })
    )
    const streams = extractFitStreams(records)
    const extrasMeta = extractFitExtrasMeta(file({ records }))
    expect(extrasMeta.powerReadings!.gaps).toEqual([[3600, 7199]])
    // The column takes no nulls
    expect(streams.watts.at(-1)).toBe(0)
    const zones = [
      { name: 'Z1', min: 0, max: 100 },
      { name: 'Z2', min: 101, max: 999 }
    ]
    expect(
      calculateZoneSeconds(streams.time, measuredPower({ ...streams, extrasMeta }), zones)
    ).toEqual([60, 3540])
  })
})

describe('running power in a developer field', () => {
  type PowerField = [units: string, nativeField: number, nativePower?: number]
  const run = (...[units, nativeField, nativePower]: PowerField) => {
    const writer = new FitWriter()
    const time = writer.time(at(0))
    writer.writeMessage('file_id', { type: 'activity', time_created: time }, null, true)
    writer.writeMessage('developer_data_id', { developer_data_index: 0 }, null, true)
    writer.writeMessage(
      'field_description',
      {
        developer_data_index: 0,
        field_definition_number: 0,
        fit_base_type_id: 'uint16',
        field_name: 'Power',
        units,
        native_mesg_num: 'record',
        native_field_num: nativeField
      } as any,
      null,
      true
    )
    for (let i = 0; i < 3; i++) {
      writer.writeMessage(
        'record',
        {
          timestamp: time + i,
          heart_rate: 120,
          ...(nativePower && { power: nativePower })
        },
        [{ field_num: 0, value: 250 + i }] as any
      )
    }
    const view = writer.finish()
    return parseFitFile(Buffer.from(view.buffer, view.byteOffset, view.byteLength))
  }

  it('is the power of a file without native power', async () => {
    const { records } = await run('Watts', 7)
    expect(extractFitStreams(records).watts).toEqual([250, 251, 252])
  })

  it('is the power of the run in a file whose ride has native power', async () => {
    const writer = new FitWriter()
    const time = writer.time(at(0))
    writer.writeMessage('file_id', { type: 'activity', time_created: time }, null, true)
    writer.writeMessage('developer_data_id', { developer_data_index: 0 }, null, true)
    writer.writeMessage(
      'field_description',
      {
        developer_data_index: 0,
        field_definition_number: 0,
        fit_base_type_id: 'uint16',
        field_name: 'Power',
        units: 'W',
        native_mesg_num: 'record',
        native_field_num: 7
      } as any,
      null,
      true
    )
    for (let i = 0; i < 20; i++) {
      writer.writeMessage(
        'record',
        { timestamp: time + i, heart_rate: 120, ...(i < 10 && i !== 5 && { power: 200 }) },
        [{ field_num: 0, value: 300 }] as any
      )
    }
    for (const [i, sport] of (['cycling', 'running'] as const).entries()) {
      const start_time = time + i * 10
      writer.writeMessage(
        'session',
        { sport, start_time, timestamp: start_time + 10, total_elapsed_time: 10 },
        null,
        true
      )
    }
    const view = writer.finish()
    const parts = splitFitSessions(
      await parseFitFile(Buffer.from(view.buffer, view.byteOffset, view.byteLength))
    )
    expect(parts.map(({ fitData }) => extractFitStreams(fitData.records).watts)).toEqual([
      [200, 200, 200, 200, 200, 0, 200, 200, 200, 200],
      Array(10).fill(300)
    ])
    expect(parts.map(({ fitData }) => fitData.hasDeveloperPower)).toEqual([false, true])
  })

  it.each<[string, PowerField, number[]]>([
    ['native power', ['Watts', 7, 300], [300, 300, 300]],
    ['another native field', ['Watts', 100], []],
    ['another unit', ['W/kg', 7], []]
  ])('is left alone with %s', async (_name, args, watts) => {
    const { records } = await run(...args)
    expect(extractFitStreams(records).watts).toEqual(watts)
  })
})

describe('a file with one sample a minute', () => {
  const records = (seconds: number[]) => seconds.map((second) => record(second, { power: 200 }))
  const minutes = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => (from + i) * 60)

  it('works out all the work', () => {
    const session = { start_time: at(0), total_timer_time: 3600, sport: 'cycling' }
    expect(complete(file({ sessions: [session], records: records(minutes(0, 60)) }))).toMatchObject(
      { kilojoules: 720, averageWatts: 200, normalizedPower: 200 }
    )
  })

  it('counts no work in a pause that the timer tells', () => {
    const session = { start_time: at(0), total_timer_time: 3480, sport: 'cycling' }
    const seconds = [...minutes(0, 30), ...minutes(33, 60)]
    const events = [
      { event: 'timer', event_type: 'start', timestamp: at(0) },
      { event: 'timer', event_type: 'stop_all', timestamp: at(1810) },
      { event: 'timer', event_type: 'start', timestamp: at(1930) },
      { event: 'timer', event_type: 'stop_all', timestamp: at(3600) }
    ]
    const workout = complete(file({ sessions: [session], records: records(seconds), events }))
    expect(workout.kilojoules).toBe(696)
  })
})
