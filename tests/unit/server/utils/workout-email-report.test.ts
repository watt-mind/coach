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
    ['broken-sensors', '50 min of training done']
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
    expect(report('manual-ride').week?.text).toContain('Some sessions of these weeks have no load')
  })

  it('judges the next session from the day of the workout', () => {
    const { next } = input('too-hard')
    const later = { ...next!, inDays: 1, daysAfter: 2 }
    expect(report('too-hard', { next: later }).next?.note).toBeUndefined()
  })
})
