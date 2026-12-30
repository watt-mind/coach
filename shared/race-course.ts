import { sectionShape } from './race-plan'

/** The course of a race from a GPX file: its profile, its climbs, and what to hold on each part. */

/** Heights at even distances from the start to the finish. */
export interface CourseProfile {
  distanceM: number
  elevations: number[]
}

export type CourseFileError = 'no_points' | 'no_elevation' | 'too_short' | 'too_long'

export type CourseLeg = 'run' | 'ride' | 'bike_leg'

export interface CourseSection {
  kind: 'climb' | 'flat' | 'descent'
  fromM: number
  toM: number
  /** Average grade in percent. */
  grade: number
  /** Height won or lost from start to end of the section. */
  heightM: number
  /** For runners. */
  paceSecPerKm: number | null
  /** For riders with a power meter; null on descents that are for rolling. */
  watts: number | null
  /** Race time at the end of the section, on a bike leg the time on the bike. */
  endSec: number | null
}

export interface RaceCourse {
  name: string | null
  distanceM: number
  ascentM: number
  descentM: number
  /** Heights at even distances, few enough for a small chart. */
  profile: number[]
  sections: CourseSection[]
  /** The file does not have the length of the race, so there are no targets. */
  isOtherDistance: boolean
}

export const MIN_COURSE_M = 1000
export const MAX_COURSE_M = 1_000_000
export const MIN_COURSE_STEPS = 10
export const MAX_COURSE_STEPS = 2000
/** Some tools write -32768 or -9999 where they know no height. */
export const MIN_HEIGHT_M = -500
export const MAX_HEIGHT_M = 9000
const STEP_M = 50
/** Recorded heights jump by a few meters from point to point. */
const SMOOTHING_M = 100
const MIN_HEIGHT_CHANGE_M = 3
const CHART_POINTS = 120

const MAX_SECTIONS = 16
const MIN_SECTION_M = 300
const CLIMB_GRADE = 0.02
/** A bend in the road is no new section unless the grade changes by this much. */
const SAME_GRADE = 0.015

interface TrackPoint {
  lat: number
  lon: number
  ele: number | null
}

const attribute = (attributes: string, name: string) =>
  Number(new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']+)["']`).exec(attributes)?.[1] ?? NaN)

function readPoints(gpx: string, tag: 'trkpt' | 'rtept') {
  const pattern = new RegExp(
    `<(?:\\w+:)?${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}\\s*>)`,
    'g'
  )
  const points: TrackPoint[] = []
  for (const [, attributes = '', content = ''] of gpx.matchAll(pattern)) {
    const lat = attribute(attributes, 'lat')
    const lon = attribute(attributes, 'lon')
    const height = /<(?:\w+:)?ele\b[^>]*>\s*([-+\d.eE]+)\s*</.exec(content)?.[1]
    const ele = height === undefined ? NaN : Number(height)
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      points.push({ lat, lon, ele: ele >= MIN_HEIGHT_M && ele <= MAX_HEIGHT_M ? ele : null })
    }
  }
  return points
}

const EARTH_RADIUS_M = 6371008.8
const radians = (degrees: number) => (degrees * Math.PI) / 180

function metersBetween(a: TrackPoint, b: TrackPoint) {
  const h =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lon - a.lon) / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Reads a GPX file into a profile small enough to keep. Runs in the browser. */
export function readCourseFile(
  gpx: string
): { profile: CourseProfile; error?: undefined } | { profile?: undefined; error: CourseFileError } {
  const track = readPoints(gpx, 'trkpt')
  const points = track.length > 1 ? track : readPoints(gpx, 'rtept')
  if (points.length < 2) return { error: 'no_points' }

  const at: { m: number; ele: number }[] = []
  let meters = 0
  points.forEach((point, i) => {
    if (i > 0) meters += metersBetween(points[i - 1]!, point)
    if (point.ele !== null) at.push({ m: meters, ele: point.ele })
  })
  if (meters < MIN_COURSE_M) return { error: 'too_short' }
  if (meters > MAX_COURSE_M) return { error: 'too_long' }
  // Route planners that know no heights leave them out or write 0 everywhere.
  if (at.length < points.length * 0.8 || at.every(({ ele }) => ele === 0)) {
    return { error: 'no_elevation' }
  }

  const steps = Math.min(MAX_COURSE_STEPS, Math.max(MIN_COURSE_STEPS, Math.round(meters / STEP_M)))
  let next = 0
  const elevations = Array.from({ length: steps + 1 }, (_, i) => {
    const m = (i * meters) / steps
    while (next < at.length - 1 && at[next]!.m < m) next += 1
    const to = at[next]!
    const from = at[Math.max(0, next - 1)]!
    const share = to.m > from.m ? Math.min(1, Math.max(0, (m - from.m) / (to.m - from.m))) : 1
    return Math.round((from.ele + (to.ele - from.ele) * share) * 10) / 10
  })
  return { profile: { distanceM: Math.round(meters), elevations } }
}

function smooth({ distanceM, elevations }: CourseProfile) {
  const stepM = distanceM / (elevations.length - 1)
  const reach = Math.max(1, Math.round(SMOOTHING_M / stepM))
  return elevations.map((_, i) => {
    // The same reach to both sides, so that the start and the finish keep their height.
    const side = Math.min(reach, i, elevations.length - 1 - i)
    const near = elevations.slice(i - side, i + side + 1)
    return near.reduce((sum, height) => sum + height, 0) / near.length
  })
}

/** The meters that a course goes up and down in total. */
export const courseClimb = (profile: CourseProfile) => heightChanges(smooth(profile))

function heightChanges(heights: number[]) {
  let ascentM = 0
  let descentM = 0
  let last = heights[0]!
  for (const height of heights) {
    if (Math.abs(height - last) < MIN_HEIGHT_CHANGE_M) continue
    if (height > last) ascentM += height - last
    else descentM += last - height
    last = height
  }
  return { ascentM: Math.round(ascentM), descentM: Math.round(descentM) }
}

/** The points where the profile bends by more than the tolerance (Ramer, Douglas and Peucker). */
function bends(heights: number[], toleranceM: number) {
  const kept = new Set([0, heights.length - 1])
  const open: [number, number][] = [[0, heights.length - 1]]
  while (open.length) {
    const [from, to] = open.pop()!
    let farthest = 0
    let index = -1
    for (let i = from + 1; i < to; i += 1) {
      const line = heights[from]! + ((heights[to]! - heights[from]!) * (i - from)) / (to - from)
      const distance = Math.abs(heights[i]! - line)
      if (distance > farthest) {
        farthest = distance
        index = i
      }
    }
    if (index > 0 && farthest > toleranceM) {
      kept.add(index)
      open.push([from, index], [index, to])
    }
  }
  return [...kept].sort((a, b) => a - b)
}

const kindOf = (grade: number) =>
  grade >= CLIMB_GRADE ? 'climb' : grade <= -CLIMB_GRADE ? 'descent' : 'flat'

/** The ends of the climbs, descents and flat parts, as positions in the profile. */
function sectionMarks(heights: number[], stepM: number) {
  const gradeOf = (from: number, to: number) =>
    (heights[to]! - heights[from]!) / ((to - from) * stepM)
  const minSteps = Math.max(MIN_SECTION_M, heights.length * stepM * 0.01) / stepM

  const split = (toleranceM: number) => {
    const marks = bends(heights, toleranceM)
    // The first mark that parts nothing goes, until all of them part something.
    for (;;) {
      const extra = marks.findIndex((mark, i) => {
        if (i === 0 || i === marks.length - 1) return false
        const before = gradeOf(marks[i - 1]!, mark)
        const after = gradeOf(mark, marks[i + 1]!)
        if (kindOf(before) === kindOf(after)) {
          return kindOf(before) === 'flat' || Math.abs(before - after) < SAME_GRADE
        }
        return false
      })
      if (extra >= 0) {
        marks.splice(extra, 1)
        continue
      }
      const short = marks.findIndex((mark, i) => i > 0 && mark - marks[i - 1]! < minSteps)
      if (short < 0 || marks.length <= 2) return marks
      // Joined with the neighbor that it resembles more.
      const grade = gradeOf(marks[short - 1]!, marks[short]!)
      const difference = (from?: number, to?: number) =>
        from === undefined || to === undefined ? Infinity : Math.abs(gradeOf(from, to) - grade)
      const toBefore = difference(marks[short - 2], marks[short - 1])
      const toAfter = difference(marks[short], marks[short + 1])
      marks.splice(toBefore <= toAfter ? short - 1 : short, 1)
    }
  }

  const range = Math.max(...heights) - Math.min(...heights)
  let toleranceM = Math.max(8, range * 0.05)
  let marks = split(toleranceM)
  while (marks.length - 1 > MAX_SECTIONS) {
    toleranceM *= 1.25
    marks = split(toleranceM)
  }
  return marks
}

/**
 * Time for a kilometer on a grade next to one on the flat, at the same effort. Uphill it follows
 * the energy cost that Minetti (2002) measured. Downhill runners gain only about half of what they
 * save, and on steep ground they brake.
 */
export function runningGradeFactor(grade: number) {
  const i = Math.min(0.45, Math.max(-0.45, grade))
  const cost = 155.4 * i ** 5 - 30.4 * i ** 4 - 43.3 * i ** 3 + 46.3 * i ** 2 + 19.5 * i + 3.6
  if (i >= 0) return cost / 3.6
  const gain = Math.max(0.87, 1 - (1 - cost / 3.6) / 2)
  return i < -0.15 ? gain + (-0.15 - i) * 3 : gain
}

/** The power on a section next to the power on the flat. */
function ridingGradeFactor(grade: number) {
  if (kindOf(grade) === 'flat') return 1
  if (grade > 0) return 1 + Math.min(0.1, grade * 1.5)
  return Math.max(0.4, 0.9 + (grade + CLIMB_GRADE) * 15)
}
/** Steeper than this the bike rolls by itself. */
const ROLLING_GRADE = -0.04

const BIKE_KG = 9
const DEFAULT_RIDER_KG = 75
const DRAG_AREA_M2 = 0.32
const ROLLING_RESISTANCE = 0.005
const AIR_KG_M3 = 1.2
const DRIVETRAIN = 0.97
const TOP_SPEED_MPS = 16.5

function ridingSpeed(watts: number, grade: number, massKg: number) {
  const angle = Math.atan(grade)
  const force = massKg * 9.81 * (Math.sin(angle) + ROLLING_RESISTANCE * Math.cos(angle))
  let slow = 0.5
  let fast = TOP_SPEED_MPS
  for (let i = 0; i < 20; i += 1) {
    const speed = (slow + fast) / 2
    const needed = speed * (force + 0.5 * AIR_KG_M3 * DRAG_AREA_M2 * speed ** 2)
    if (needed > watts * DRIVETRAIN) fast = speed
    else slow = speed
  }
  return (slow + fast) / 2
}

export interface CourseEffort {
  /** The time for the whole course, null when it is not known. */
  seconds?: number | null
  /** Set when positions follow the official distance and not the one of the file. */
  raceDistanceM?: number | null
  leg: CourseLeg
  /** Normalized power to hold, for riders with a power meter. */
  watts?: number | null
  /** Where climbs should stay below. */
  climbWatts?: number | null
  weightKg?: number | null
}

export function describeCourse(
  profile: CourseProfile & { name: string | null },
  effort: CourseEffort
): RaceCourse {
  const heights = smooth(profile)
  const steps = heights.length - 1
  const stepM = profile.distanceM / steps
  const marks = sectionMarks(heights, stepM)
  const lengthM = effort.raceDistanceM ?? profile.distanceM
  const toRace = lengthM / profile.distanceM
  const gradeAt = (step: number) => (heights[step + 1]! - heights[step]!) / stepM

  const parts = marks.slice(1).map((to, i) => {
    const from = marks[i]!
    const heightM = heights[to]! - heights[from]!
    return { from, to, heightM, grade: heightM / ((to - from) * stepM) }
  })

  const isRun = effort.leg === 'run'
  /** Relative times of the sections, brought to the time of the race below. */
  let times: number[]
  let watts: number[] = []
  if (isRun) {
    const { ends, factors } = sectionShape(lengthM)
    const shape = (step: number) => factors[ends.filter((end) => step / steps >= end).length]!
    times = parts.map(({ from, to }) => {
      let sum = 0
      for (let step = from; step < to; step += 1) {
        sum += runningGradeFactor(gradeAt(step)) * shape(step)
      }
      return sum
    })
  } else {
    const massKg = (effort.weightKg || DEFAULT_RIDER_KG) + BIKE_KG
    const target = effort.watts || massKg * 2
    const limit = effort.climbWatts ?? Infinity
    times = []
    let base = target
    // Harder climbs and easier descents, so that the normalized power still meets the target.
    for (let round = 0; round < 4; round += 1) {
      watts = parts.map(({ grade }) => {
        const held = base * ridingGradeFactor(grade)
        return grade >= CLIMB_GRADE ? Math.min(limit, held) : held
      })
      times = parts.map(({ from, to }, i) => {
        let sum = 0
        for (let step = from; step < to; step += 1) {
          sum += stepM / ridingSpeed(watts[i]!, gradeAt(step), massKg)
        }
        return sum
      })
      const total = times.reduce((sum, time) => sum + time, 0)
      const load = times.reduce((sum, time, i) => sum + time * watts[i]! ** 4, 0)
      base = Math.min(base * (target / (load / total) ** 0.25), target * 1.05)
    }
  }

  const { seconds } = effort
  const scale = (seconds ?? 0) / times.reduce((sum, time) => sum + time, 0)
  let elapsed = 0
  const sections = parts.map((part, i): CourseSection => {
    const fromM = part.from * stepM * toRace
    const toM = part.to * stepM * toRace
    const time = times[i]! * scale
    elapsed += time
    return {
      kind: kindOf(part.grade),
      fromM,
      toM,
      grade: Math.round(part.grade * 1000) / 10,
      heightM: Math.round(part.heightM),
      paceSecPerKm: seconds && isRun ? (time / (toM - fromM)) * 1000 : null,
      watts: effort.watts && part.grade > ROLLING_GRADE ? Math.round(watts[i]! / 5) * 5 : null,
      endSec: seconds ? Math.round(elapsed) : null
    }
  })

  const every = Math.max(1, Math.ceil(steps / CHART_POINTS))
  const chart = heights.filter((_, i) => i % every === 0)
  return {
    name: profile.name,
    distanceM: Math.round(lengthM),
    ...heightChanges(heights),
    profile: chart.map((height) => Math.round(height)),
    sections,
    isOtherDistance: false
  }
}
