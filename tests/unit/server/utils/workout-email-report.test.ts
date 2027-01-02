import { describe, expect, it } from 'vitest'
import {
  buildWorkoutEmailReport,
  type WorkoutEmailInput
} from '../../../../server/utils/workout-email-report'
import { workoutEmailExamples } from '../../fixtures/workout-email-examples'

const input = (example: string, changes: Partial<WorkoutEmailInput> = {}) => ({
  ...workoutEmailExamples[example]!().input,
  ...changes
})
const report = (example: string, changes?: Partial<WorkoutEmailInput>) =>
  buildWorkoutEmailReport(input(example, changes))
const titles = ({ findings }: { findings: Array<{ title: string }> }) =>
  findings.map(({ title }) => title)

const efforts = (...watts: number[]) => watts.map((value) => ({ seconds: 480, watts: value }))

describe('the news of a workout', () => {
  it.each([
    ['intervals', 'You got stronger with every effort'],
    ['personal-best', 'New personal best over 20 min'],
    ['long-run', 'Your longest run in 6 weeks'],
    ['too-hard', 'Harder than planned'],
    ['new-athlete', 'A steady endurance session'],
    ['strength', '52 min of strength work done']
  ])('%s: %s', (example, headline) => {
    expect(report(example).headline).toBe(headline)
  })

  it('calls nothing a record while the history is short', () => {
    const { history } = input('personal-best')
    expect(report('personal-best', { history: history.slice(0, 4) }).headline).not.toContain('best')
  })

  it('puts a missed plan before other news, but not before a record', () => {
    const plan = { durationSec: 9000, load: 170 }
    expect(report('intervals', { plan }).headline).toBe('Shorter than planned')
    expect(report('personal-best', { plan }).headline).toBe('New personal best over 20 min')
  })

  it('says the same thing only once', () => {
    for (const example of Object.keys(workoutEmailExamples)) {
      const { headline, summary, findings, plan } = report(example)
      expect(titles({ findings })).not.toContain(headline)
      expect(plan?.verdict).not.toBe(summary)
    }
  })
})

describe('efforts', () => {
  it.each([
    [[270, 268, 271, 269], '4 even efforts'],
    [[285, 275, 262, 250], 'The last effort was harder to hold'],
    [[260, 255, 265, 280], 'You finished stronger than you started']
  ])('%j: %s', (watts, title) => {
    const result = report('intervals', { efforts: efforts(...watts) })
    expect([result.headline, ...titles(result)]).toContain(title)
  })

  it('lists no efforts of different kinds as one set', () => {
    const mixed = [60, 1200, 300].map((seconds) => ({ seconds, watts: 250 }))
    expect(report('intervals', { efforts: mixed }).efforts).toBeUndefined()
  })
})

describe('plan', () => {
  const { workout } = input('intervals')
  it.each([
    [{ durationSec: 4320, load: 87 }, 'match'],
    [{ durationSec: 7200, load: 120 }, 'asked for'],
    [{ durationSec: 3000, load: 62 }, 'extra time'],
    [{ durationSec: 4320, load: 140 }, 'felt tired']
  ])('%o', (plan, words) => {
    const result = report('intervals', { plan, efforts: [] })
    expect(`${result.summary} ${result.plan?.verdict}`).toContain(words)
  })

  it('does not compare a heart rate load with a planned one', () => {
    const result = report('intervals', { workout: { ...workout, isTrimp: true, load: 180 } })
    expect(result.plan?.rows.map(({ label }) => label)).toEqual(['Duration'])
    expect(result.stats.find(({ label }) => label === 'Load')).toMatchObject({ unit: 'TRIMP' })
  })
})

describe('week, form and what comes next', () => {
  it('warns of a hard session right after a hard one', () => {
    expect(report('too-hard').next?.note).toContain('another demanding session')
    const next = { ...input('too-hard').next!, inDays: 3 }
    expect(report('too-hard', { next }).next?.note).toBeUndefined()
  })

  it('compares no week with weeks that are missing', () => {
    expect(report('new-athlete').week).toBeUndefined()
  })

  it('shows a load of zero', () => {
    const { workout } = input('intervals')
    const { stats } = report('intervals', { workout: { ...workout, load: 0 } })
    expect(stats.find(({ label }) => label === 'Load')?.value).toBe('0')
  })
})

it('survives a recording with gaps and no usable values', () => {
  const time = Array.from({ length: 900 }, (_, index) => index)
  const empty = time.map(() => null)
  for (const streams of [null, { time, watts: empty }, { time, watts: [1, 2], heartrate: empty }]) {
    const result = report('intervals', { streams })
    expect(result.shape).toBeUndefined()
    expect(result.zones).toBeUndefined()
  }
  const watts = time.map((second) => (second % 300 < 100 ? null : 200))
  expect(JSON.stringify(report('intervals', { streams: { time, watts } }))).not.toMatch(
    /NaN|Infinity|undefined/
  )
})

describe('every sport and missing data', () => {
  it.each([
    ['swim', 'Faster than usual'],
    ['row', '5 even efforts'],
    ['ski-day', '4:48 h of training done'],
    ['hike', 'Good to have you back at it'],
    ['manual-ride', '45 min of training done'],
    ['broken-sensors', '50 min of training done'],
    ['hilly-ride', 'Your most climbing in 5 weeks'],
    ['warm-run', 'Done as planned'],
    ['race-week', 'Done as planned']
  ])('%s: %s', (example, headline) => {
    expect(report(example).headline).toBe(headline)
  })

  it('tells swims and rows in metres', () => {
    const value = (example: string) =>
      report(example, { distanceUnits: 'Miles' }).stats.find(({ label }) => label === 'Distance')
    expect(value('swim')).toMatchObject({ value: '2,600', unit: 'm', usual: 'usually 2,300 m' })
    expect(value('row')).toMatchObject({ value: '11,400', unit: 'm' })
  })

  it('does not count the metres of a ski lift', () => {
    expect(report('ski-day').stats.map(({ label }) => label)).not.toContain('Climbing')
    const { workout } = input('ski-day')
    const tour = report('ski-day', { workout: { ...workout, type: 'BackcountrySki' } })
    expect(tour.stats.map(({ label }) => label)).toContain('Climbing')
  })

  it.each(['WeightTraining', 'Crossfit', 'RockClimbing', 'Snowboard', 'Surfing', 'Workout'])(
    'calls %s with a low heart rate no easy day',
    (type) => {
      const { workout } = input('ski-day')
      const { headline, summary } = report('ski-day', { workout: { ...workout, type } })
      expect(headline).toContain('4:48 h')
      expect(summary).toContain('muscles')
    }
  )

  it('does not hold strength work to a planned load', () => {
    const plan = { durationSec: 3120, load: 12 }
    expect(report('strength', { plan })).toMatchObject({
      headline: 'Done as planned',
      plan: { verdict: 'The time matches what was planned.', rows: [{ label: 'Duration' }] }
    })
  })

  it('judges a session by no sensor that recorded only a small part of it', () => {
    const result = report('broken-sensors')
    expect(result.shape).toBeUndefined()
    expect(result.zones).toBeUndefined()
  })

  it('leaves out a distance that nobody covers', () => {
    const labels = report('broken-sensors').stats.map(({ label }) => label)
    expect(labels).not.toContain('Distance')
    expect(labels).not.toContain('Avg pace')
  })

  it('shows no pace for the intervals of a ride without power', () => {
    const result = report('intervals', {
      efforts: [1, 2, 3].map(() => ({ seconds: 480, speed: 9, heartRate: 160 }))
    })
    expect(result.efforts?.[0]?.value).toBe('160 bpm')
    expect(JSON.stringify(result)).not.toContain('/km')
  })

  it('compares an e-bike ride with no other rides', () => {
    const { workout } = input('intervals')
    const { stats } = report('intervals', { workout: { ...workout, type: 'EBikeRide' } })
    expect(stats.every(({ usual }) => !usual)).toBe(true)
  })

  it('draws no conclusion from weeks in which sessions have no load', () => {
    expect(report('manual-ride').week?.text).toContain('no comparable load')
  })

  it('judges the next session from the day of the workout', () => {
    const { next } = input('too-hard')
    const later = { ...next!, inDays: 1, daysAfter: 2 }
    expect(report('too-hard', { next: later }).next?.note).toBeUndefined()
  })
})

describe('what a coach would say', () => {
  const day = 24 * 60 * 60 * 1000
  const ride = (example: string, changes: object) => {
    const { workout } = input(example)
    return { workout: { ...workout, ...changes } }
  }

  it('keeps the zone after one that lies across others', () => {
    const { powerZones } = input('intervals')
    const [z1, z2, z3, z4, ...rest] = powerZones!
    const sweetSpot = { name: 'Sweet spot', min: z3!.max - 10, max: z4!.min + 15 }
    const { zones } = report('intervals', { powerZones: [z1!, z2!, z3!, sweetSpot, z4!, ...rest] })
    expect(zones).toEqual(report('intervals').zones)
  })

  it('calls hours of easy work no recovery', () => {
    const time = Array.from({ length: 9000 }, (_, second) => second)
    const changes = (length: number) => ({
      ...ride('hike', { durationSec: length, type: 'Hike' }),
      history: [],
      streams: { time: time.slice(0, length), heartrate: time.slice(0, length).map(() => 105) },
      hrZones: input('ski-day').hrZones,
      lthr: 170
    })
    expect(report('hike', changes(2700)).headline).toBe('An easy recovery session')
    expect(report('hike', changes(9000)).headline).toBe('A steady endurance session')
  })

  it('notices a session that was shorter and harder than planned', () => {
    const plan = { durationSec: 7200, load: 60 }
    const result = report('intervals', { plan })
    expect(result.headline).toBe('Harder than planned')
    expect(result.summary).toContain('Easy days make the hard ones work')
  })

  it('does not lecture about easy days after a hard plan', () => {
    const { summary } = report('intervals', { plan: { durationSec: 4320, load: 68 } })
    expect(summary).toContain('a little more time to recover')
  })

  it('tells the heart rate cost of a steady run', () => {
    const time = Array.from({ length: 4500 }, (_, second) => second)
    const changes = (rise: number) => ({
      ...ride('long-run', { durationSec: 4500, distanceMeters: 13500, elevationGain: 20 }),
      history: [],
      streams: {
        time,
        heartrate: time.map((second) => 122 + (second * rise) / 4500),
        speed: time.map(() => 3)
      }
    })
    expect(titles(report('long-run', changes(2)))).toContain('Your heart rate stayed steady')
    const drifting = report('long-run', changes(36))
    expect(titles(drifting)).toContain('Your heart rate climbed in the second half')
    expect(JSON.stringify(drifting.findings)).toContain('for the same pace')
  })

  it('tells of the biggest climb and of surges', () => {
    const { history, workout } = input('too-hard')
    const climb = report('too-hard', {
      plan: null,
      workout: { ...workout, elevationGain: 1500 },
      history: history.map((entry) => ({
        ...entry,
        elevationGain: 400,
        date: new Date(entry.date.getTime() - 5 * day)
      }))
    })
    expect(titles(climb).concat(climb.headline).join()).toMatch(/most climbing in \d+ weeks/)
    const time = Array.from({ length: 5400 }, (_, second) => second)
    const surges = report('too-hard', {
      plan: null,
      history: [],
      workout: { ...workout, durationSec: 5400, averageWatts: 145, normalizedPower: 185 },
      streams: { time, watts: time.map(() => 145) }
    })
    expect(titles(surges)).toContain('Your effort went up and down a lot')
  })

  it('warns after three demanding days in a row', () => {
    const { history, workout } = input('too-hard')
    const hard = [1, 2].map((days) => ({
      ...workout,
      date: new Date(workout.date.getTime() - days * day),
      load: 130
    }))
    const older = history.filter(({ date }) => workout.date.getTime() - date.getTime() > 3 * day)
    expect(titles(report('too-hard', { history: [...older, ...hard] }))).toContain(
      '3 demanding days in a row'
    )
  })

  it.each([
    [{ ctl: 30, atl: 48 }, 'easy days will do more for you now'],
    [{ ctl: 50, atl: 20 }, 'because you trained little lately'],
    [{ ctl: 50, atl: 40 }, 'so you are fresh']
  ])('reads the form of %j', (fitness, text) => {
    expect(report('intervals', { fitness }).week?.fitnessText).toContain(text)
  })

  it('shows the week of someone back from a week off', () => {
    const { history, workout } = input('intervals')
    const rested = history.filter(({ date }) => {
      const days = (workout.date.getTime() - date.getTime()) / day
      return days < 1 || days >= 14
    })
    const { week } = report('intervals', { history: rested })
    expect(week?.text).toBe('One session of 1:12 h in the last 7 days.')
    expect(week?.fitness).toHaveLength(3)
  })

  it('tells a lighter week before an event from a rest', () => {
    const { workout } = input('intervals')
    const text = report('intervals', {
      workout: { ...workout, load: 20 },
      history: input('intervals').history.map((entry) =>
        workout.date.getTime() - entry.date.getTime() < 7 * day ? { ...entry, load: 30 } : entry
      ),
      event: { title: 'Race', inDays: 6 }
    }).week?.text
    expect(text).toContain('6 days to go to your event')
  })

  it('adds up no loads of different scales', () => {
    const { history } = input('intervals')
    const mixed = history.map((entry, index) => (index % 4 ? entry : { ...entry, isTrimp: true }))
    expect(report('intervals', { history: mixed }).week?.text).toContain('no comparable load')
  })

  it('shows runners their pace, not the watts of their watch', () => {
    const set = [3.9, 3.92, 3.9, 3.91].map((speed) => ({ seconds: 300, speed, watts: 290 }))
    const result = report('long-run', { efforts: set })
    expect(result.efforts?.[0]?.value).toBe('4:16/km')
  })

  it('leaves out an average from the minutes before a strap stopped', () => {
    expect(report('broken-sensors').stats.map(({ label }) => label)).not.toContain('Avg heart rate')
  })

  it('promises comparisons only while it shows none', () => {
    expect(titles(report('new-athlete'))).toContain('Comparisons start soon')
    expect(titles(report('intervals', { isNew: true }))).not.toContain('Comparisons start soon')
  })

  it('compares the average power that it also shows, if the normalized power agrees', () => {
    const ride = { type: 'Ride', durationSec: 3600, averageHr: 140, load: 60 }
    const rides = (normalizedPower: number) => ({
      efforts: [],
      streams: undefined,
      plan: undefined,
      workout: { ...input('intervals').workout, ...ride, averageWatts: 200, normalizedPower: 212 },
      history: [3, 5, 8, 10, 12].map((days) => ({
        ...ride,
        date: new Date(input('intervals').workout.date.getTime() - days * 86400000),
        averageWatts: 180,
        normalizedPower
      }))
    })
    const textOf = (changes: Partial<WorkoutEmailInput>) => {
      const { headline, summary, findings } = report('intervals', changes)
      return [headline, summary, ...findings.flatMap(({ title, text }) => [title, text])].join(' ')
    }
    expect(textOf(rides(190))).toContain('You held 200 W at an average of 140 bpm')
    expect(textOf(rides(212))).not.toContain('You held')
  })

  it('calls no session the longest that is shorter than usual', () => {
    const { workout } = input('long-run')
    const quiet = [3, 10, 50, 53, 56, 59, 62, 65, 68].map((days) => ({
      ...workout,
      date: new Date(workout.date.getTime() - days * 86400000),
      distanceMeters: workout.distanceMeters! * (days > 40 ? 1.4 : 0.5)
    }))
    expect(report('long-run', { history: quiet }).headline).not.toContain('longest')
  })

  it('does not take the zeros of a broken power meter for an easy ride', () => {
    const time = Array.from({ length: 4 * 3600 }, (_, second) => second)
    const result = report('intervals', {
      workout: { ...input('intervals').workout, durationSec: time.length, averageHr: null },
      streams: { time, watts: time.map((second) => (second % 20 ? 0 : 150)) },
      efforts: [],
      plan: null
    })
    expect(result.headline).not.toContain('recovery')
    expect(result.shape).toBeUndefined()
    expect(result.zones).toBeUndefined()
  })

  it('calls a normal week after quiet ones no big step while the athlete is fresh', () => {
    const { workout } = input('intervals')
    const session = { type: 'Ride', durationSec: 3600 }
    const history = [2, 8, 15, 22, 25].map((days) => ({
      ...session,
      date: new Date(workout.date.getTime() - days * 86400000),
      load: days < 7 ? 60 : 20
    }))
    const week = (ctl: number, atl: number) =>
      report('intervals', { history, fitness: { ctl, atl } }).week?.text
    expect(week(40, 30)).toContain('a step that builds fitness')
    expect(week(20, 30)).toContain('a big step')
  })
})
