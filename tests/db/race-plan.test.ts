import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { buildRacePlan } from '../../server/utils/race-plan'
import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'

const userId = 'race-plan-user'
const otherId = 'race-plan-other-user'
const user = { id: userId, timezone: 'UTC', distanceUnits: 'Kilometers' }
const now = new Date('2026-12-20T12:00:00Z')

function addRun(
  id: string,
  daysAgo: number,
  distanceMeters: number,
  durationSec: number,
  more = {}
) {
  return prisma.workout.create({
    data: {
      id,
      userId,
      type: 'Run',
      title: id,
      date: new Date(now.getTime() - daysAgo * 86400000),
      durationSec,
      distanceMeters,
      source: 'manual',
      externalId: id,
      ...more
    }
  })
}

const addEvent = (more = {}) =>
  prisma.event.create({
    data: {
      userId,
      title: 'City race',
      date: new Date('2027-01-10T00:00:00Z'),
      type: 'Run',
      subType: 'Running (10k)',
      ...more
    }
  })

beforeEach(async () => {
  await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } })
  await prisma.user.create({ data: { id: userId, email: 'race-plan@example.test', weight: 70 } })
})
afterAll(() => prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } }))

describe('buildRacePlan', () => {
  it('finds the fast stretch inside of an easy run', async () => {
    await addRun('tempo', 5, 9000, 3000)
    // 2 km easy, 5 km at 4:00 per km, 2 km easy
    const time: number[] = []
    const distance: number[] = []
    let meters = 0
    for (let second = 0; second <= 3000; second += 1) {
      time.push(second)
      distance.push(meters)
      meters += second >= 900 && second < 2100 ? 5000 / 1200 : 4000 / 1800
    }
    await workoutStreamRepository.upsert('tempo', { time, distance } as any)

    const plan = await buildRacePlan(user, await addEvent(), now)

    expect(plan?.prediction?.basis).toMatchObject({ distanceM: 5000, workout: { id: 'tempo' } })
    expect(plan!.prediction!.basis.durationSec).toBeCloseTo(1200, -1)
    expect(plan!.target).toEqual({ seconds: plan!.prediction!.middleSec, source: 'prediction' })
    expect(plan!.sections.at(-1)!.endSec).toBe(plan!.target!.seconds)
  })

  it('counts the rests between intervals, which the stored duration leaves out', async () => {
    // 10 x 1 km in 3:45 with 2 minutes of standing in between
    await addRun('intervals', 5, 10000, 2250)
    const time: number[] = []
    const distance: number[] = []
    for (let second = 0; second < 10 * 345; second += 1) {
      const isRunning = second % 345 < 225
      time.push(second)
      distance.push(
        Math.floor(second / 345) * 1000 + (isRunning ? ((second % 345) * 1000) / 225 : 1000)
      )
    }
    await workoutStreamRepository.upsert('intervals', { time, distance } as any)
    await addRun('without-streams', 6, 10000, 2250, { elapsedTimeSec: 3450 })

    const plan = await buildRacePlan(user, await addEvent(), now)
    expect(plan!.prediction!.middleSec).toBeGreaterThan(3000)
  })

  it('falls back to the stored distance when the recorded one is unusable', async () => {
    await addRun('race', 5, 10000, 3000, { elapsedTimeSec: 0 })
    const event = await addEvent()
    for (const [time, distance] of [
      [[0], [0]],
      [
        [0, 1500, 3000],
        [0, 0, 0]
      ]
    ]) {
      await workoutStreamRepository.upsert('race', { time, distance } as any)
      const plan = await buildRacePlan(user, event, now)
      expect(plan!.prediction!.basis.durationSec).toBe(3000)
    }
    // A missing last sample is stored as 0. The 10 km were done one sample earlier.
    await workoutStreamRepository.upsert('race', {
      time: [0, 1500, 2990, 3000],
      distance: [0, 5000, 10000, 0]
    } as any)
    const plan = await buildRacePlan(user, event, now)
    expect(plan!.prediction!.middleSec).toBe(2990)
  })

  it('leaves out rides, duplicates, old runs and runs of others', async () => {
    await prisma.user.create({ data: { id: otherId, email: 'race-plan-other@example.test' } })
    await addRun('foreign', 5, 10000, 2400, { userId: otherId })
    await addRun('ride', 5, 20000, 2400, { type: 'Ride' })
    await addRun('copy', 5, 10000, 2400, { isDuplicate: true })
    await addRun('old', 120, 10000, 2400)

    const plan = await buildRacePlan(user, await addEvent(), now)
    expect(plan).toMatchObject({ prediction: null, noPrediction: 'no_runs', target: null })
    expect(plan!.fueling).toBeNull()
  })

  it('paces for the expected duration unless it is far too fast', async () => {
    await addRun('race', 5, 10000, 3000)

    const likely = await buildRacePlan(user, await addEvent({ expectedDuration: 0.82 }), now)
    expect(likely).toMatchObject({
      target: { seconds: 2952, source: 'event' },
      unlikelyDuration: null
    })

    const careful = await buildRacePlan(user, await addEvent({ expectedDuration: 1.5 }), now)
    expect(careful).toMatchObject({
      target: { seconds: 5400, source: 'event' },
      unlikelyDuration: { seconds: 5400, isFaster: false }
    })

    const tooFast = await buildRacePlan(user, await addEvent({ expectedDuration: 0.5 }), now)
    expect(tooFast).toMatchObject({
      target: { seconds: 3000, source: 'prediction' },
      unlikelyDuration: { seconds: 1800, isFaster: true }
    })
  })

  it('fuels a ride of a known duration by the settings of the athlete', async () => {
    await prisma.userNutritionSettings.create({
      data: { userId, currentCarbMax: 80, sweatRate: 0.6, sodiumTarget: 1000 }
    })
    const ride = await addEvent({ type: 'Ride', subType: 'Gran Fondo', expectedDuration: 5 })

    const plan = await buildRacePlan(user, ride, now)
    expect(plan).toMatchObject({
      prediction: null,
      noPrediction: null,
      fueling: { carbsPerHour: 80, fluidPerHourMl: { low: 300, high: 600 } }
    })

    const withoutNutrition = { ...user, nutritionTrackingEnabled: false }
    expect(await buildRacePlan(withoutNutrition, ride, now)).toMatchObject({
      fueling: null,
      hasNutrition: false
    })
  })

  it('gives a power target to athletes who ride with a power meter', async () => {
    await prisma.sportSettings.create({
      data: { userId, name: 'Default', isDefault: true, types: [], ftp: 250 }
    })
    const ride = await addEvent({ type: 'Ride', subType: 'Gran Fondo', expectedDuration: 5 })
    const watts = { type: 'Ride', averageWatts: 180 }

    // Watts that Strava worked out, and a run with power
    await addRun('estimated', 5, 40000, 9000, { ...watts, rawJson: { device_watts: false } })
    await addRun('laps', 5, 40000, 9000, { ...watts, rawJson: { laps: [{ device_watts: false }] } })
    // The visible copy of a ride has the watts of its hidden one
    await addRun('visible', 5, 40000, 9000, watts)
    await addRun('hidden', 5, 40000, 9000, {
      ...watts,
      isDuplicate: true,
      duplicateOf: 'visible',
      rawJson: { device_watts: false }
    })
    await addRun('motor', 5, 40000, 9000, { type: 'EMountainBikeRide', averageWatts: 200 })
    await addRun('run', 5, 10000, 20000, { averageWatts: 300 })
    await addRun('old', 120, 40000, 9000, watts)
    expect(await buildRacePlan(user, ride, now)).toMatchObject({
      power: null,
      powerNeedsDuration: false
    })

    await addRun('measured', 6, 40000, 7200, { ...watts, rawJson: { id: 1 } })
    expect((await buildRacePlan(user, ride, now))!.power).toMatchObject({
      ftp: 250,
      watts: { low: 185, high: 205 },
      isLeg: false,
      climbWatts: null,
      shortLongestRideSec: 9000
    })

    const triathlon = { type: 'Triathlon', subType: 'Triathlon (70.3)' }
    const half = await addEvent({ ...triathlon, expectedDuration: 5.5, elevation: 800 })
    expect((await buildRacePlan(user, half, now))!.power).toMatchObject({
      isLeg: true,
      seconds: 9900,
      climbWatts: expect.any(Number)
    })

    const open = await addEvent(triathlon)
    expect(await buildRacePlan(user, open, now)).toMatchObject({
      power: null,
      powerNeedsDuration: true
    })
  })

  it('makes no plan for races that are over, take several days, or are no endurance race', async () => {
    const past = await addEvent({ date: new Date('2026-12-19T00:00:00Z') })
    const stages = await addEvent({ endDate: new Date('2027-01-12T00:00:00Z') })
    const swim = await addEvent({ type: 'Swim', subType: 'Open Water' })
    for (const event of [past, stages, swim]) {
      expect(await buildRacePlan(user, event, now)).toBeNull()
    }
    // Race day itself still has its plan, by the calendar of the athlete
    const today = await addEvent({ date: new Date('2026-12-19T00:00:00Z') })
    const west = { ...user, timezone: 'Pacific/Honolulu' }
    expect(await buildRacePlan(west, today, new Date('2026-12-20T05:00:00Z'))).not.toBeNull()
  })
})
