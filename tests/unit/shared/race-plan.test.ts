import { describe, expect, it } from 'vitest'
import {
  isPlausibleEffort,
  longestRunMeters,
  noPredictionReason,
  predictRace,
  raceDistance,
  raceFueling,
  racePower,
  raceSections,
  raceSport,
  raceTarget,
  raceWeek,
  steadyBikeShare,
  thresholdEffort,
  type RaceEffort
} from '../../../shared/race-plan'

const now = new Date('2026-12-20T12:00:00Z')
const daysAgo = (days: number) => new Date(now.getTime() - days * 86400000).toISOString()
const run = (id: string, distanceM: number, durationSec: number, days = 7): RaceEffort => ({
  distanceM,
  durationSec,
  workout: { id, title: id, date: daysAgo(days) }
})
const HALF = 21097.5
const MARATHON = 42195

describe('events a race plan is made for', () => {
  it('reads the sport from the type, also of synced events', () => {
    expect(raceSport({ type: 'Run' })).toBe('RUN')
    expect(raceSport({ type: 'VirtualRide' })).toBe('RIDE')
    expect(raceSport({ type: 'Triathlon' })).toBe('TRIATHLON')
    expect(raceSport({ type: 'Run', subType: 'Duathlon' })).toBe('TRIATHLON')
    expect(raceSport({ type: 'Swim' })).toBeNull()
    expect(raceSport({ type: null })).toBeNull()
  })

  it('takes the standard distance for a rounded or missing one', () => {
    expect(raceDistance({ distanceKm: 42 })).toBe(MARATHON)
    expect(raceDistance({ distanceKm: 21.1 })).toBe(HALF)
    expect(raceDistance({ subType: 'Half Marathon' })).toBe(HALF)
    expect(raceDistance({ distanceKm: 15 })).toBe(15000)
    expect(raceDistance({ type: 'Run' })).toBeNull()
  })

  it('predicts road runs from 5 km to a marathon only', () => {
    const marathon = { type: 'Run', subType: 'Marathon' }
    expect(noPredictionReason(marathon)).toBeNull()
    expect(noPredictionReason({ ...marathon, elevationM: 400 })).toBeNull()
    expect(noPredictionReason({ ...marathon, elevationM: 1200 })).toBe('course')
    expect(noPredictionReason({ ...marathon, terrain: 'Technical' })).toBe('course')
    expect(noPredictionReason({ type: 'Run', subType: 'Trail Run', distanceKm: 20 })).toBe('course')
    expect(noPredictionReason({ type: 'Run', distanceKm: 3 })).toBe('distance_range')
    expect(noPredictionReason({ type: 'Run', distanceKm: 100 })).toBe('distance_range')
    expect(noPredictionReason({ type: 'Run' })).toBe('distance_missing')
  })
})

describe('predictRace', () => {
  const predict = (distanceM: number, efforts: RaceEffort[], more = {}) =>
    predictRace({ distanceM, efforts, longestRunM: distanceM, now, ...more })!

  it('uses Riegel up to the half marathon', () => {
    // 40:00 for 10 km is 1:28:15 for a half marathon with an exponent of 1.06
    const half = predict(HALF, [run('a', 10000, 2400)])
    expect(half.middleSec).toBe(88 * 60)
    expect(half.fastSec).toBeLessThan(half.middleSec)
    expect(half.slowSec).toBeGreaterThan(half.middleSec)
  })

  it('expects a marathon slower than Riegel does', () => {
    const half = run('a', HALF, 105 * 60)
    const marathon = predict(MARATHON, [half])
    const riegel = 105 * 60 * 2 ** 1.06
    expect(marathon.fastSec).toBeLessThan(riegel)
    expect(marathon.middleSec - riegel).toBeGreaterThan(8 * 60)
    expect(marathon.slowSec - riegel).toBeGreaterThan(20 * 60)
  })

  it('returns the time of the race itself for a run of that distance', () => {
    expect(predict(10000, [run('a', 10000, 2700)]).middleSec).toBe(2700)
    expect(predict(MARATHON, [run('a', MARATHON, 4 * 3600)]).middleSec).toBe(4 * 3600)
  })

  it('rests on the run that promises the most and skips impossible ones', () => {
    const prediction = predict(10000, [
      run('easy', 10000, 3600),
      run('fast', 5000, 1260),
      run('by car', 10000, 600)
    ])
    expect(prediction.basis.workout?.id).toBe('fast')
  })

  it('is slower on a hilly course, and the range is wider', () => {
    const efforts = [run('a', 10000, 2400)]
    const flat = predict(HALF, efforts)
    const hilly = predict(HALF, efforts, { elevationM: 300 })
    expect(hilly.fastSec).toBe(flat.fastSec)
    expect(hilly.middleSec).toBeGreaterThan(flat.middleSec)
    expect(hilly.slowSec - flat.slowSec).toBeGreaterThan(hilly.middleSec - flat.middleSec)
  })

  it('says how sure it is', () => {
    const hard = [run('a', 10000, 2400), run('b', 10000, 2450)]
    const easy = ['c', 'd', 'e'].map((id) => run(id, 10000, 3000))
    expect(predict(HALF, [...hard, ...easy]).confidence).toBe('high')
    // One run alone can be a wrong recording
    expect(predict(HALF, [hard[0]!, ...easy]).confidence).toBe('medium')
    expect(predict(HALF, [run('a', 10000, 2400, 70)]).confidence).toBe('low')
    expect(predict(MARATHON, [run('a', 5000, 1200), run('b', 5000, 1210)]).confidence).toBe('low')
    expect(predict(HALF, [], { threshold: thresholdEffort(4) }).confidence).toBe('low')
  })

  it('counts two stretches of the same run once', () => {
    const both = [run('a', 10000, 2400), run('a', 5000, 1155)]
    const easy = ['c', 'd', 'e'].map((id) => run(id, 10000, 3000))
    expect(predict(HALF, [...both, ...easy]).confidence).toBe('medium')
  })

  it('leaves room for a faster race when all runs may have been easy', () => {
    const easy = predict(10000, [run('a', 10000, 4200), run('b', 9000, 3800), run('c', 9500, 4000)])
    expect(easy).toMatchObject({ mayBeFaster: true, confidence: 'medium' })
    expect(easy.fastSec).toBeLessThan(64 * 60)
    const withRace = predict(10000, [
      run('race', 10000, 3600),
      ...['a', 'b', 'c'].map((id) => run(id, 10000, 4200))
    ])
    expect(withRace.mayBeFaster).toBe(false)
  })

  it('names a longest run that is short for the race', () => {
    const efforts = [run('a', HALF, 5400), run('b', HALF, 5450)]
    const prediction = predict(MARATHON, efforts, { longestRunM: HALF })
    expect(prediction.shortLongestRunM).toBe(HALF)
    expect(prediction.confidence).toBe('medium')
    expect(predict(MARATHON, efforts, { longestRunM: 32000 }).shortLongestRunM).toBeNull()
  })

  it('treats no run at all like a short longest run', () => {
    const options = { threshold: thresholdEffort(4), longestRunM: 0 }
    const prediction = predict(MARATHON, [], options)!
    expect(prediction.shortLongestRunM).toBe(0)
    expect(raceTarget(prediction, 0, MARATHON).target!.seconds).toBe(prediction.slowSec)
  })

  it('needs a run or a threshold pace', () => {
    expect(predict(10000, [])).toBeNull()
    expect(predict(10000, [], { threshold: thresholdEffort(4) }).basis.workout).toBeUndefined()
    expect(thresholdEffort(null)).toBeNull()
    expect(thresholdEffort(12)).toBeNull()
  })
})

it('sorts out drives, walks and short jogs', () => {
  expect(isPlausibleEffort(run('a', 5000, 1500))).toBe(true)
  expect(isPlausibleEffort(run('a', 5000, 500))).toBe(false)
  expect(isPlausibleEffort(run('a', 5000, 6000))).toBe(false)
  expect(isPlausibleEffort(run('a', 3000, 900))).toBe(false)
})

describe('raceTarget', () => {
  const target = (
    distanceM: number,
    efforts: RaceEffort[],
    expectedSec: number,
    longestRunM = distanceM
  ) => raceTarget(predictRace({ distanceM, efforts, longestRunM, now })!, expectedSec, distanceM)
  const fiveK = [run('a', 5000, 1200)]

  it('always follows a careful time', () => {
    expect(target(MARATHON, fiveK, 4.5 * 3600, 8000)).toEqual({
      target: { seconds: 16200, source: 'event' },
      unlikelyDuration: { seconds: 16200, isFaster: false }
    })
  })

  it('does not pace a marathon for a time that is far too fast', () => {
    const { target: used, unlikelyDuration } = target(MARATHON, fiveK, 2.5 * 3600)
    expect(used!.source).toBe('prediction')
    expect(unlikelyDuration).toEqual({ seconds: 9000, isFaster: true })
  })

  it('never paces a longer race as fast as the run it rests on', () => {
    const goals = [69, 75, 80].map((minutes) => target(HALF, fiveK, minutes * 60, 8000))
    expect(goals.map(({ target: used }) => used!.source)).toEqual(Array(3).fill('prediction'))
    expect(target(HALF, fiveK, 80 * 60).target!.source).toBe('prediction')
  })

  it('warns about a time in the fast half when the long runs are missing', () => {
    // The middle is 3:20
    expect(target(MARATHON, fiveK, 195 * 60, 8000)).toMatchObject({
      target: { source: 'event' },
      unlikelyDuration: { isFaster: true }
    })
    expect(target(MARATHON, fiveK, 167 * 60, 8000)).toMatchObject({
      target: { source: 'prediction' },
      unlikelyDuration: { isFaster: true }
    })
  })

  it('follows a brave time for a short race', () => {
    expect(target(10000, [run('a', 10000, 4200)], 3600).target!.source).toBe('event')
    expect(target(10000, [run('a', 10000, 4200)], 1800).target!.source).toBe('prediction')
  })

  it('takes the slow end when the long runs are missing', () => {
    const prediction = predictRace({ distanceM: MARATHON, efforts: fiveK, longestRunM: 8000, now })!
    expect(raceTarget(prediction, 0, MARATHON).target!.seconds).toBe(prediction.slowSec)
  })
})

describe('raceSections', () => {
  it.each([
    [5000, 1500, 1000],
    [HALF, 6300, 1000],
    [MARATHON, 4 * 3600, 1609.344]
  ])('covers %d m in the target time, ending sections at whole units', (distance, time, unit) => {
    const sections = raceSections(distance, time, unit)
    expect(sections).toHaveLength(3)
    expect(sections[0]!.fromM).toBe(0)
    expect(sections.at(-1)!.toM).toBe(distance)
    expect(sections.at(-1)!.endSec).toBe(time)
    for (const section of sections.slice(0, -1)) {
      expect(section.toM / unit).toBeCloseTo(Math.round(section.toM / unit))
    }
    expect(sections[0]!.paceSecPerKm).toBeGreaterThan(sections[1]!.paceSecPerKm)
  })
})

describe('raceFueling', () => {
  const fuel = (hours: number, more = {}) =>
    raceFueling({
      seconds: hours * 3600,
      weightKg: 70,
      carbLimitPerHour: 90,
      sweatRateLph: 0.8,
      sodiumMgPerLiter: 750,
      ...more
    })

  it('asks for more carbs the longer the race is, up to what the athlete tolerates', () => {
    expect([0.4, 1, 2, 4].map((hours) => fuel(hours).carbsPerHour)).toEqual([0, 30, 60, 90])
    expect(fuel(4, { carbLimitPerHour: 60 })).toMatchObject({ carbsPerHour: 60, carbsTotal: 240 })
  })

  it('stays at or under a maximum that is no multiple of five', () => {
    expect(fuel(3, { carbLimitPerHour: 53 })).toMatchObject({ carbsPerHour: 53, carbsTotal: 159 })
  })

  it('never asks to drink more than is sweated out or than 800 ml an hour', () => {
    expect(fuel(2).fluidPerHourMl).toEqual({ low: 400, high: 800 })
    expect(fuel(2, { sweatRateLph: 1.6 }).fluidPerHourMl!.high).toBe(800)
    expect(fuel(2, { sweatRateLph: 0.5 }).fluidPerHourMl).toEqual({ low: 250, high: 500 })
    expect(fuel(0.4).fluidPerHourMl).toBeNull()
  })

  it('plans less fluid for light athletes and long hours on the course', () => {
    expect(fuel(3, { weightKg: 48 }).fluidPerHourMl!.high).toBe(600)
    expect(fuel(6).fluidPerHourMl!.high).toBe(600)
  })

  it('does not call a long race short when the athlete eats nothing on the way', () => {
    expect(fuel(3, { carbLimitPerHour: 0 })).toMatchObject({ carbsPerHour: 0, isShort: false })
    expect(fuel(0.4).isShort).toBe(true)
  })

  it('limits carb loading for heavy athletes', () => {
    expect(fuel(3, { weightKg: 110 }).loadingCarbsPerDay!.high).toBe(800)
  })

  it('adds sodium and carb loading for long races only', () => {
    expect(fuel(1)).toMatchObject({ sodiumPerHourMg: null, hasCarbLoading: false })
    expect(fuel(3)).toMatchObject({
      sodiumPerHourMg: 450,
      hasCarbLoading: true,
      loadingCarbsPerDay: { low: 560, high: 700 }
    })
  })

  it('leaves out grams by weight when the weight is unknown', () => {
    expect(fuel(3, { weightKg: null })).toMatchObject({
      mealCarbs: null,
      loadingCarbsPerDay: null,
      hasCarbLoading: true
    })
  })
})

it('leaves food out of the race week when nutrition tracking is off', () => {
  const steps = (hasNutrition: boolean) =>
    raceWeek({ hasNutrition, hasCarbLoading: true }).map(({ step }) => step)
  expect(steps(true)).toEqual(['taper', 'gear', 'carbs', 'logistics', 'breakfast', 'start'])
  expect(steps(false)).toEqual(['taper', 'gear', 'logistics', 'start'])
})

it('dates the B race taper like the training block and keeps the checklist in order', () => {
  const week = (priority: string) =>
    raceWeek({ priority, hasNutrition: true, hasCarbLoading: true })
  expect(week('B').find(({ step }) => step === 'taper')?.daysBefore).toBe(2)
  const days = week('B').map(({ daysBefore }) => daysBefore)
  expect(days).toEqual([...days].sort((a, b) => b - a))
  expect(week('A').find(({ step }) => step === 'taper')?.daysBefore).toBe(7)
})

it('fits the race week to the kind of race', () => {
  const steps = (more: object) =>
    raceWeek({ hasNutrition: false, hasCarbLoading: false, ...more }).map(({ step }) => step)
  expect(steps({ priority: 'C' })).not.toContain('taper')
  expect(steps({ priority: 'A' })).toContain('taper')
  expect(steps({ subType: 'Criterium' })).not.toContain('start')
  expect(steps({ subType: 'road_race' })).not.toContain('start')
  expect(raceSport({ type: 'Ride', subType: 'Social Ride' })).toBeNull()
})

describe('longestRunMeters', () => {
  it('leaves out a recording that no run can be', () => {
    const real = { distanceM: 12000, durationSec: 4200 }
    const impossible = { distanceM: 30000, durationSec: 1200 }
    expect(longestRunMeters([real, impossible])).toBe(12000)
    expect(longestRunMeters([impossible])).toBe(0)
  })
})
it.each([10800, 10900])(
  'keeps rounded carbs within the trained maximum for %s seconds',
  (seconds) => {
    const fuel = raceFueling({
      seconds,
      weightKg: 70,
      carbLimitPerHour: 48,
      sweatRateLph: 0.6,
      sodiumMgPerLiter: 600
    })
    expect(fuel.carbsPerHour).toBeLessThanOrEqual(48)
    expect(fuel.carbsTotal).toBeLessThanOrEqual((48 * seconds) / 3600)
  }
)

it.each(['Swimrun', 'Aquabike', 'Aquathlon'])('does not pace a %s as a single sport', (type) => {
  expect(raceSport({ type })).toBe('TRIATHLON')
})

it.each(['Handcycle', 'Hand Cycling', 'WheelchairPushRun'])(
  'does not prescribe a ride or road run for a %s event',
  (type) => {
    expect(raceSport({ type })).toBeNull()
  }
)

describe('racePower', () => {
  const power = (raceSec: number, more = {}) =>
    racePower({
      raceSec,
      bikeShare: 1,
      hasRunAfter: false,
      ftp: 250,
      hasClimbs: false,
      longestRideSec: raceSec,
      ...more
    })

  it('asks for less the longer the ride is, up to a day', () => {
    expect(power(3600)).toMatchObject({
      watts: { low: 235, high: 250 },
      percent: { low: 94, high: 100 }
    })
    expect(power(5 * 3600)!.watts).toEqual({ low: 185, high: 205 })
    const highs = [0.1, 0.5, 1, 1.5, 2.5, 5, 7, 11, 24].map((h) => power(h * 3600)!.watts.high)
    expect(highs).toEqual([...highs].sort((a, b) => b - a))
    expect(power(24 * 3600)!.watts.high).toBeLessThan(150)
    expect(power(30 * 3600)).toBeNull()
  })

  it('keeps something for the run of a triathlon', () => {
    const leg = power(11 * 3600, { bikeShare: 0.5, hasRunAfter: true })!
    expect(leg).toMatchObject({ seconds: 5.5 * 3600, isLeg: true })
    expect(leg.percent.low).toBe(65)
    expect(leg.percent.high).toBe(73)
  })

  it('caps climbs at the threshold power on hilly long rides only', () => {
    expect(power(5 * 3600, { hasClimbs: true })!.climbWatts).toBe(225)
    expect(power(1.5 * 3600, { hasClimbs: true })!.climbWatts).toBe(250)
    expect(power(3600, { hasClimbs: true })!.climbWatts).toBeNull()
    expect(power(5 * 3600)!.climbWatts).toBeNull()
  })

  it('warns when the longest ride is far shorter', () => {
    expect(power(5 * 3600, { longestRideSec: 7200 })!.shortLongestRideSec).toBe(7200)
    expect(power(5 * 3600, { longestRideSec: 4 * 3600 })!.shortLongestRideSec).toBeNull()
    expect(power(3600, { longestRideSec: 600 })!.shortLongestRideSec).toBeNull()
  })
})

it.each([
  ['Ride', 'Gran Fondo', 1],
  ['Ride', 'Time Trial', 1],
  ['Ride', null, 1],
  ['Ride', 'Criterium', null],
  ['Ride', 'Road Race', null],
  ['Ride', 'MTB (XC)', null],
  ['EBikeRide', null, null],
  ['EMountainBikeRide', null, null],
  ['MountainBikeRide', 'MTB (Marathon)', 1],
  ['Ride', 'Cyclo-cross', null],
  ['Handcycle', null, null],
  ['Run', 'Marathon', null],
  ['Triathlon', 'Triathlon (70.3)', 0.5],
  ['Triathlon', 'Duathlon', 0.55],
  ['Triathlon', 'Aquathlon', null]
])('knows the steady riding of a %s, %s', (type, subType, share) => {
  expect(steadyBikeShare({ type, subType })).toBe(share)
})

it('goes by the title of an event without a race type', () => {
  expect(steadyBikeShare({ type: 'Ride', title: 'Town Crit' })).toBeNull()
  expect(steadyBikeShare({ type: 'Ride', title: 'Critical Mass 200' })).toBe(1)
  expect(steadyBikeShare({ type: 'Ride', subType: 'Gravel', title: 'Road race' })).toBe(1)
})
