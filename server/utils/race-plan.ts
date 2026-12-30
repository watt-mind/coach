import type { Event } from '@prisma/client'
import { courseClimb, describeCourse, type CourseLeg } from '../../shared/race-course'
import {
  bikeLegSeconds,
  DEFAULT_SWEAT_RATE_LPH,
  MIN_EFFORT_M,
  RACE_EFFORT_WINDOW_DAYS,
  noPredictionReason,
  predictRace,
  longestRunMeters,
  hasMotor,
  raceDistance,
  raceFueling,
  racePower,
  raceSections,
  enduranceRaceSport,
  raceTarget,
  raceWeek,
  steadyBikeShare,
  thresholdEffort,
  type RaceEffort,
  type RacePlan
} from '../../shared/race-plan'
import { containsText } from '../../shared/text-filter'
import { adaptiveSport } from '../../shared/adaptive-sports'
import { raceFormat, sportFamily } from '../../shared/sport-family'
import { getEndOfDayUTC, getUserLocalDate, getUserTimezone } from './date'
import { prisma } from './db'
import { getUserNutritionSettings } from './nutrition/settings'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { workoutStreamRepository } from './repositories/workoutStreamRepository'
import { bodyMetricResolver } from './services/bodyMetricResolver'
import { pbDetectionService, sportCategory } from './services/pbDetectionService'

const EFFORT_DISTANCES_M: Record<string, number> = {
  RUN_5K: 5000,
  RUN_10K: 10000,
  RUN_HM: 21097.5,
  RUN_MARATHON: 42195
}
const MAX_RUNS = 120
const STREAM_BATCH = 20
const GPS_NOISE_M = 100
const DAY_MS = 24 * 60 * 60 * 1000

/** The fastest stretches of the runs of the last weeks, and the longest of these runs. */
async function recentRunEfforts(userId: string, now: Date, timezone: string) {
  // A run entered without a time sits at noon of its day, also before noon.
  const until = getEndOfDayUTC(timezone, now)
  const workouts = await prisma.workout.findMany({
    where: {
      userId,
      isDuplicate: false,
      OR: [{ type: containsText('run') }, { type: containsText('treadmill') }],
      date: { gte: new Date(now.getTime() - RACE_EFFORT_WINDOW_DAYS * DAY_MS), lte: until },
      distanceMeters: { gte: MIN_EFFORT_M }
    },
    orderBy: { date: 'desc' },
    take: MAX_RUNS,
    select: {
      id: true,
      title: true,
      date: true,
      type: true,
      distanceMeters: true,
      durationSec: true,
      elapsedTimeSec: true
    }
  })
  const runs = workouts.filter((workout) => sportCategory(workout.type) === 'RUN')

  const efforts: RaceEffort[] = []
  const lengths: { distanceM: number; durationSec: number }[] = []
  for (let start = 0; start < runs.length; start += STREAM_BATCH) {
    const batch = runs.slice(start, start + STREAM_BATCH)
    const streams = await workoutStreamRepository.findSeriesByWorkoutIds(
      batch.map((run) => run.id),
      ['time', 'distance']
    )
    for (const run of batch) {
      const workout = { id: run.id, title: run.title, date: run.date.toISOString() }
      const { time, distance } = streams.get(run.id) ?? {}
      const samples: number[] = Array.isArray(time) && Array.isArray(distance) ? distance : []
      // By the clock and not by the stored duration, which can leave out rests between intervals.
      const recorded = {
        distanceM: pbDetectionService.recordedDistance(time as number[], samples),
        durationSec: Number(time?.at(-1)) - Number(time?.[0])
      }
      // The stored distance often counts the jumps as well.
      const readings = samples.filter((meters) => meters != null).map(Number)
      const shownM = readings.reduce((max, m) => Math.max(max, m), 0) - (readings[0] ?? 0)
      const hasJump = recorded.durationSec > 0 && shownM - recorded.distanceM > GPS_NOISE_M
      const distanceM = hasJump
        ? Math.min(run.distanceMeters!, recorded.distanceM)
        : run.distanceMeters!
      lengths.push({ distanceM, durationSec: run.durationSec || run.elapsedTimeSec || 0 })

      if (!(recorded.distanceM >= MIN_EFFORT_M) || !(recorded.durationSec > 0)) {
        const durationSec = run.elapsedTimeSec || run.durationSec
        efforts.push({ distanceM, durationSec, workout })
        continue
      }
      efforts.push({ ...recorded, workout })
      const stretches = pbDetectionService.findFastestDistanceSegments(
        time as number[],
        distance as number[]
      )
      for (const { type, value } of stretches) {
        const distanceM = EFFORT_DISTANCES_M[type]
        if (distanceM) efforts.push({ distanceM, durationSec: value, workout })
      }
    }
    await new Promise<void>((resolve) => setImmediate(resolve))
  }

  return { efforts, longestRunM: longestRunMeters(lengths) }
}

/** What a power target is worked out from; null for athletes without a power meter or an FTP. */
async function ridingPower(userId: string, type: string, now: Date, timezone: string) {
  const settings = await sportSettingsRepository.getForActivityType(userId, type, undefined, {
    createDefault: false
  })
  const ftp: number | null | undefined = settings?.ftp
  if (!ftp) return null

  const recent = {
    userId,
    date: {
      gte: new Date(now.getTime() - RACE_EFFORT_WINDOW_DAYS * DAY_MS),
      lte: getEndOfDayUTC(timezone, now)
    }
  }
  const [workouts, estimated] = await Promise.all([
    prisma.workout.findMany({
      where: { ...recent, isDuplicate: false },
      select: { id: true, type: true, durationSec: true, averageWatts: true }
    }),
    // Strava works out watts for rides without a power meter as well, and the visible copy of a ride
    // can have taken them over from a hidden one.
    prisma.workout.findMany({
      where: {
        ...recent,
        OR: [
          { rawJson: { path: ['device_watts'], equals: false } },
          { rawJson: { path: ['laps', '0', 'device_watts'], equals: false } }
        ]
      },
      select: { id: true, duplicateOf: true, averageWatts: true }
    })
  ])
  const rides = workouts.filter(({ type }) => sportFamily(type) === 'Ride' && !hasMotor(type))
  const isEstimated = (ride: { id: string; averageWatts: number | null }) =>
    estimated.some(
      ({ id, duplicateOf, averageWatts }) =>
        id === ride.id || (duplicateOf === ride.id && averageWatts === ride.averageWatts)
    )
  const hasPowerMeter = rides.some((ride) => (ride.averageWatts ?? 0) > 0 && !isEstimated(ride))
  if (!hasPowerMeter) return null
  return { ftp, longestRideSec: Math.max(0, ...rides.map((ride) => ride.durationSec)) }
}

/** How much the length of the course file may differ from the distance of the race. */
const COURSE_TOLERANCE = 0.1

const middle = ({ low, high }: { low: number; high: number }) => (low + high) / 2

/** What a course file is good for; null for races whose pace the others decide. */
function courseLegOf(isOnFoot: boolean, bikeShare: number | null): CourseLeg | null {
  if (isOnFoot) return 'run'
  if (!bikeShare) return null
  return bikeShare < 1 ? 'bike_leg' : 'ride'
}

/** Null for events without a race plan: over, several days long, or not an endurance race. */
export async function buildRacePlan(
  user: {
    id: string
    timezone?: string | null
    distanceUnits?: string | null
    nutritionTrackingEnabled?: boolean | null
  },
  event: Event,
  now = new Date()
): Promise<RacePlan | null> {
  const sport = enduranceRaceSport(event)
  const timezone = user.timezone || (await getUserTimezone(user.id))
  const today = getUserLocalDate(timezone, now)
  const isMultiDay = Boolean(event.endDate && event.endDate > event.date)
  if (!sport || isMultiDay || event.date < today) return null

  // Running history says nothing about a wheelchair race, which still gets fueling and its week.
  const isOnFoot = sport === 'RUN' && !adaptiveSport(`${event.type} ${event.subType}`)
  const bikeShare = steadyBikeShare(event)
  const courseLeg = courseLegOf(isOnFoot, bikeShare)
  const file = courseLeg
    ? await prisma.eventCourse.findUnique({ where: { eventId: event.id } })
    : null
  const race = {
    type: event.type,
    subType: event.subType,
    distanceKm: event.distance,
    elevationM: event.elevation,
    terrain: event.terrain
  }
  const statedM = raceDistance(race)
  const climb = file ? courseClimb(file) : null
  // A bike leg is most of the race, and by how much differs from race to race.
  const isOtherDistance = Boolean(
    file &&
    statedM &&
    (courseLeg === 'bike_leg'
      ? file.distanceM > statedM || file.distanceM < statedM / 2
      : Math.abs(file.distanceM - statedM) > statedM * COURSE_TOLERANCE)
  )
  // What the event doesn't say. The profile of a bike leg says nothing about the whole race.
  if (file && climb && courseLeg !== 'bike_leg' && !isOtherDistance) {
    if (!statedM) race.distanceKm = file.distanceM / 1000
    race.elevationM ??= climb.ascentM
  }
  const plan: RacePlan = {
    prediction: null,
    noPrediction: null,
    target: null,
    unlikelyDuration: null,
    sections: [],
    power: null,
    powerNeedsDuration: false,
    courseLeg,
    course: null,
    fueling: null,
    hasNutrition: user.nutritionTrackingEnabled ?? true,
    week: []
  }

  const distanceM = raceDistance(race)
  if (isOnFoot) plan.noPrediction = noPredictionReason(race)
  if (isOnFoot && !plan.noPrediction && distanceM) {
    const [{ efforts, longestRunM }, settings] = await Promise.all([
      recentRunEfforts(user.id, now, timezone),
      sportSettingsRepository.getForActivityType(user.id, 'Run', undefined, {
        createDefault: false
      })
    ])
    plan.prediction = predictRace({
      distanceM,
      elevationM: race.elevationM,
      efforts,
      threshold: thresholdEffort(settings?.thresholdPace),
      longestRunM,
      now
    })
    if (!plan.prediction) plan.noPrediction = 'no_runs'
  }

  const expectedSec = Math.round((event.expectedDuration ?? 0) * 3600)
  const { prediction } = plan
  if (prediction) {
    Object.assign(plan, raceTarget(prediction, expectedSec, distanceM!))
    const unitM = user.distanceUnits === 'Miles' ? 1609.344 : 1000
    plan.sections = raceSections(distanceM!, plan.target!.seconds, unitM)
  } else if (expectedSec > 0) {
    plan.target = { seconds: expectedSec, source: 'event' }
  }

  const rideType = (bikeShare === 1 && event.type) || 'Ride'
  const riding = bikeShare ? await ridingPower(user.id, rideType, now, timezone) : null
  plan.powerNeedsDuration = Boolean(riding && !plan.target)
  if (bikeShare && riding && plan.target) {
    const format = raceFormat(event.subType) ?? raceFormat(event.type)
    plan.power = racePower({
      ...riding,
      raceSec: plan.target.seconds,
      bikeShare,
      hasRunAfter: bikeShare < 1 && format !== 'aquabike',
      hasClimbs: ((isOtherDistance ? null : climb?.ascentM) ?? race.elevationM ?? 0) > 0
    })
  }

  const weight =
    plan.target && (plan.hasNutrition || file)
      ? await bodyMetricResolver.resolveEffectiveWeight(user.id)
      : null
  if (file && courseLeg) {
    const { target, power } = plan
    const seconds =
      target && (bikeShare ? bikeLegSeconds(target.seconds, bikeShare) : target.seconds)
    plan.course = {
      ...describeCourse(file, {
        leg: courseLeg,
        ...(!isOtherDistance && {
          seconds,
          raceDistanceM: courseLeg === 'bike_leg' ? null : distanceM,
          watts: power && middle(power.watts),
          climbWatts: power?.climbWatts,
          weightKg: weight?.value
        })
      }),
      isOtherDistance
    }
  }

  if (plan.hasNutrition && plan.target) {
    const settings = await getUserNutritionSettings(user.id)
    plan.fueling = raceFueling({
      seconds: plan.target.seconds,
      weightKg: weight?.value ?? null,
      carbLimitPerHour: settings.currentCarbMax,
      sweatRateLph: settings.sweatRate || DEFAULT_SWEAT_RATE_LPH,
      sodiumMgPerLiter: settings.sodiumTarget
    })
  }

  plan.week = raceWeek({
    subType: event.subType,
    priority: event.priority,
    hasNutrition: plan.hasNutrition,
    hasCarbLoading: plan.fueling?.hasCarbLoading ?? false
  })
  return plan
}
