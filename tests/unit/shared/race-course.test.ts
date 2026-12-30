import { describe, expect, it } from 'vitest'
import {
  describeCourse,
  readCourseFile,
  runningGradeFactor,
  type CourseProfile
} from '../../../shared/race-course'

/** Parts of [kilometers, grade in percent], in steps of 50 m. */
function profileOf(parts: [number, number][], noiseM = 0): CourseProfile {
  const elevations = [200]
  for (const [km, grade] of parts) {
    for (let i = 0; i < km * 20; i += 1) {
      elevations.push(elevations.at(-1)! + (50 * grade) / 100)
    }
  }
  return {
    distanceM: (elevations.length - 1) * 50,
    elevations: elevations.map((height, i) => height + noiseM * Math.sin(i * 2.3))
  }
}

const named = (profile: CourseProfile) => ({ ...profile, name: 'course.gpx' })

/** A point every 100 m to the north. */
function gpx(heights: (number | null)[], tag = 'trkpt') {
  const points = heights.map((height, i) => {
    const lat = (47 + (i * 100) / 111195).toFixed(6)
    return height === null
      ? `<${tag} lon="19.0" lat="${lat}"/>`
      : `<${tag} lat="${lat}" lon='19.0'><ele>${height}</ele><time>2026-01-01T00:00:00Z</time></${tag}>`
  })
  return `<?xml version="1.0"?><gpx>${points.join('\n')}</gpx>`
}

describe('readCourseFile', () => {
  it('reads the length and the heights of a track', () => {
    const { profile } = readCourseFile(gpx(Array.from({ length: 51 }, (_, i) => 100 + i)))
    expect(profile!.distanceM).toBeGreaterThan(4990)
    expect(profile!.distanceM).toBeLessThan(5010)
    expect(profile!.elevations).toHaveLength(101)
    expect(profile!.elevations[0]).toBe(100)
    expect(profile!.elevations[50]).toBeCloseTo(125, 0)
    expect(profile!.elevations.at(-1)).toBe(150)
  })

  it('reads a planned route, and fills in single points without a height', () => {
    const heights = Array.from({ length: 51 }, (_, i) =>
      i === 20 ? null : i === 30 ? -32768 : 100 + i
    )
    const { profile } = readCourseFile(gpx(heights, 'rtept'))
    expect(profile!.elevations[40]).toBeCloseTo(120, 0)
    expect(profile!.elevations[60]).toBeCloseTo(130, 0)
  })

  it('says what is wrong with a file', () => {
    expect(readCourseFile('<gpx></gpx>').error).toBe('no_points')
    expect(readCourseFile('hello').error).toBe('no_points')
    expect(readCourseFile(gpx(Array(51).fill(null))).error).toBe('no_elevation')
    expect(readCourseFile(gpx(Array(51).fill(0))).error).toBe('no_elevation')
    expect(readCourseFile(gpx(Array(51).fill(-9999))).error).toBe('no_elevation')
    expect(readCourseFile(gpx([1, 2, 3])).error).toBe('too_short')
  })
})

describe('describeCourse', () => {
  const hilly = profileOf(
    [
      [3, 0],
      [2, 6],
      [2, -6],
      [3, 0]
    ],
    0.5
  )

  it('finds the climb and the descent between the flat parts', () => {
    const course = describeCourse(named(hilly), { leg: 'run' })
    expect(course.sections.map(({ kind }) => kind)).toEqual(['flat', 'climb', 'descent', 'flat'])
    const climb = course.sections[1]!
    expect(climb.fromM).toBeGreaterThan(2700)
    expect(climb.fromM).toBeLessThan(3300)
    expect(climb.heightM).toBeGreaterThan(105)
    expect(climb.heightM).toBeLessThan(125)
    expect(course.ascentM).toBeGreaterThan(105)
    expect(course.ascentM).toBeLessThan(125)
    expect(climb).toMatchObject({ paceSecPerKm: null, watts: null, endSec: null })
  })

  it('keeps a flat course in one piece', () => {
    const course = describeCourse(named(profileOf([[10, 0]], 1)), { leg: 'run', seconds: 3000 })
    expect(course.sections).toHaveLength(1)
    expect(course.sections[0]!.endSec).toBe(3000)
    expect(course.ascentM).toBeLessThan(5)
  })

  it('keeps the list readable on a course with many climbs', () => {
    const parts = Array.from({ length: 40 }, (_, i): [number, number] => [2, i % 2 ? -7 : 7])
    const { sections } = describeCourse(named(profileOf(parts)), { leg: 'run' })
    expect(sections.length).toBeLessThanOrEqual(16)
    expect(sections[0]!.fromM).toBe(0)
    expect(sections.at(-1)!.toM).toBeCloseTo(80000)
  })

  it('paces a run by effort and arrives at the target time', () => {
    const { sections } = describeCourse(named(hilly), {
      leg: 'run',
      seconds: 3000,
      raceDistanceM: 10000
    })
    const [start, climb, descent, finish] = sections.map((section) => section.paceSecPerKm!)
    expect(climb).toBeGreaterThan(start! * 1.25)
    expect(descent).toBeLessThan(finish!)
    expect(descent).toBeGreaterThan(finish! * 0.85)
    expect(sections.at(-1)!.endSec).toBe(3000)
    expect(sections.at(-1)!.toM).toBeCloseTo(10000)
    const total = sections.reduce(
      (sum, { fromM, toM, paceSecPerKm }) => sum + ((toM - fromM) / 1000) * paceSecPerKm!,
      0
    )
    expect(total).toBeCloseTo(3000, 0)
  })

  it('rides climbs harder than the flat, below the limit, and rolls down', () => {
    const ride = profileOf([
      [20, 0],
      [8, 6],
      [8, -6],
      [20, 0]
    ])
    const { sections } = describeCourse(named(ride), {
      leg: 'ride',
      seconds: 7200,
      watts: 200,
      climbWatts: 215,
      weightKg: 75
    })
    const [flat, climb, descent] = sections
    expect(flat!.watts).toBeGreaterThan(185)
    expect(flat!.watts).toBeLessThanOrEqual(210)
    expect(climb!.watts).toBeGreaterThan(flat!.watts!)
    expect(climb!.watts).toBeLessThanOrEqual(215)
    expect(descent!.watts).toBeNull()
    const seconds = (i: number) => sections[i]!.endSec! - (sections[i - 1]?.endSec ?? 0)
    expect(seconds(1)).toBeGreaterThan(seconds(2) * 2)
    expect(sections.at(-1)!.endSec).toBe(7200)
  })

  it('shows arrival times also without a power meter', () => {
    const { sections } = describeCourse(named(hilly), { leg: 'bike_leg', seconds: 1200 })
    expect(sections.every(({ watts }) => watts === null)).toBe(true)
    expect(sections.at(-1)!.endSec).toBe(1200)
  })
})

it('costs more time uphill than it gives back downhill', () => {
  expect(runningGradeFactor(0)).toBe(1)
  for (const grade of [0.02, 0.05, 0.1, 0.2, 0.4]) {
    expect(runningGradeFactor(grade) + runningGradeFactor(-grade)).toBeGreaterThan(2)
  }
  expect(runningGradeFactor(-0.25)).toBeGreaterThan(1)
})
