import { afterAll, beforeEach, expect, it } from 'vitest'
import { doneSessionsRepair } from '../../cli/backfill/done-sessions'
import { garminWorkRepair } from '../../cli/backfill/garmin-work'
import {
  climbsRepair,
  daysRepair,
  heartRatesRepair,
  heightsRepair,
  polarStartsRepair,
  stressRepair,
  workRepair
} from '../../cli/backfill/impossible-values'
import {
  applyValueRepair,
  restoreValues,
  type ValueRepair,
  type ValueStep
} from '../../cli/backfill/value-repair'
import { prisma } from '../../server/utils/db'

const userId = 'value-repairs-user'
const date = new Date('2026-11-03T00:00:00Z')
const clear = () => prisma.user.deleteMany({ where: { id: userId } })

beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id: userId, email: 'value-repairs@example.test' } })
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

const plan = (id: string, data: object = {}) =>
  prisma.plannedWorkout.create({
    data: { id, userId, externalId: id, date, title: id, type: 'Ride', durationSec: 3600, ...data }
  })
const workout = (id: string, data: object = {}) =>
  prisma.workout.create({
    data: {
      id,
      userId,
      externalId: id,
      source: 'garmin',
      date,
      title: id,
      type: 'Ride',
      durationSec: 3600,
      ...data
    }
  })
const lastSteps = <Row>(steps: ValueStep<Row>[]) => [
  ...new Map(steps.map((step) => [step.key, step])).values()
]

it('completes open sessions that have a visible activity, and undoes it', async () => {
  const wiped = await plan('wiped', { completed: false, completionStatus: 'COMPLETED' })
  await plan('linked')
  await plan('skipped', { completionStatus: 'SKIPPED' })
  await plan('hidden')
  await plan('open')
  for (const id of ['wiped', 'linked', 'skipped', 'hidden']) {
    await workout(`w-${id}`, { plannedWorkoutId: id, isDuplicate: id === 'hidden' })
  }
  const rows = await doneSessionsRepair.find(prisma, userId)
  expect(rows.map((row) => row.id)).toEqual(['linked', 'wiped'])

  const steps: ValueStep<(typeof rows)[number]>[] = []
  const undo = { save: (step: (typeof steps)[number]) => void steps.push(step) }
  expect(await applyValueRepair(prisma, doneSessionsRepair, rows, undo)).toEqual({
    changed: 2,
    skipped: 0,
    failed: 0,
    incomplete: []
  })
  expect(await prisma.plannedWorkout.findUnique({ where: { id: 'wiped' } })).toEqual({
    ...wiped,
    completed: true
  })
  expect(await doneSessionsRepair.find(prisma, userId)).toEqual([])

  await prisma.plannedWorkout.update({
    where: { id: 'linked' },
    data: { completionStatus: 'SKIPPED', completed: false }
  })
  expect(await restoreValues(prisma, doneSessionsRepair, lastSteps(steps))).toEqual({
    restored: 1,
    changedSince: 1,
    unfinished: 0
  })
  expect(await prisma.plannedWorkout.findUnique({ where: { id: 'wiped' } })).toEqual(wiped)
})

it('clears only the work that is the energy burned, and undoes it', async () => {
  await workout('burned', { calories: 500, kilojoules: 2093 })
  await workout('real', { calories: 500, kilojoules: 520 })
  await workout('entered', {
    calories: 500,
    kilojoules: 2092,
    manuallyEditedFields: ['kilojoules']
  })
  await workout('strava', { source: 'strava', calories: 480, kilojoules: 1255 })
  await workout('strava-copy', {
    calories: 300,
    kilojoules: 1255,
    isDuplicate: true,
    duplicateOf: 'strava'
  })
  await workout('other', { source: 'strava', calories: 500, kilojoules: 2092 })
  const rows = await garminWorkRepair.find(prisma, userId)
  expect(rows.map((row) => row.id)).toEqual(['burned', 'strava', 'strava-copy'])

  await prisma.workout.update({ where: { id: 'burned' }, data: { kilojoules: 510 } })
  const steps: ValueStep<(typeof rows)[number]>[] = []
  const undo = { save: (step: (typeof steps)[number]) => void steps.push(step) }
  expect(await applyValueRepair(prisma, garminWorkRepair, rows, undo)).toMatchObject({
    changed: 2,
    skipped: 1
  })
  const work = async (id: string) =>
    (await prisma.workout.findUniqueOrThrow({ where: { id } })).kilojoules
  expect(await work('strava')).toBeNull()
  expect(await work('burned')).toBe(510)

  const unfinished = lastSteps(steps).map(({ changed: _changed, ...step }) => step)
  expect(await restoreValues(prisma, garminWorkRepair, unfinished)).toMatchObject({ unfinished: 3 })
  await restoreValues(prisma, garminWorkRepair, lastSteps(steps))
  expect(await work('strava')).toBe(1255)
  expect(await work('burned')).toBe(510)
})

/** Repairs what `find` lists, and returns how to undo it. */
async function runValueRepair<Row extends { id: string; userId: string }>(
  repair: ValueRepair<Row>
) {
  const rows = await repair.find(prisma, userId)
  const steps: ValueStep<Row>[] = []
  const undo = { save: (step: ValueStep<Row>) => void steps.push(step) }
  const sum = await applyValueRepair(prisma, repair, rows, undo)
  return { sum, restore: () => restoreValues(prisma, repair, lastSteps(steps)) }
}

it('clears impossible climbs and gives their record to the next best workout', async () => {
  await workout('absurd', { source: 'intervals', elevationGain: 909_389 })
  await workout('hilly', { elevationGain: 1200 })
  await workout('entered', {
    elevationGain: 9000,
    manuallyEditedFields: ['elevationGain']
  })
  for (const id of ['absurd', 'hilly']) {
    await prisma.workoutStreamV2.create({ data: { workoutId: id, time: [0, 1] } })
  }
  await prisma.personalBest.create({
    data: {
      userId,
      type: 'ELEVATION_GAIN',
      category: 'CYCLE',
      value: 909_389,
      unit: 'm',
      date,
      workoutId: 'absurd'
    }
  })
  await prisma.workout.update({
    where: { id: 'entered' },
    data: { isDuplicate: true, duplicateOf: 'hilly' }
  })
  const { sum, restore } = await runValueRepair(climbsRepair)
  expect(sum).toMatchObject({ changed: 1, failed: 0, incomplete: [] })
  const climb = async (id: string) =>
    (await prisma.workout.findUniqueOrThrow({ where: { id } })).elevationGain
  expect(await climb('absurd')).toBeNull()
  expect(await climb('hilly')).toBe(1200)
  expect(await climb('entered')).toBe(9000)
  expect(await prisma.personalBest.findMany({ where: { userId } })).toMatchObject([
    { type: 'ELEVATION_GAIN', value: 1200, workoutId: 'hilly' }
  ])
  await restore()
  expect(await climb('absurd')).toBe(909_389)
})

it('clears a heart rate of 0 and a stress below 0', async () => {
  await workout('no-sensor', { source: 'withings', averageHr: 0, maxHr: 140 })
  await workout('sensor', { averageHr: 120, maxHr: 150 })
  await prisma.wellness.create({ data: { id: 'vr-stress', userId, date, stress: -2, mood: 5 } })
  const heart = await runValueRepair(heartRatesRepair)
  const stress = await runValueRepair(stressRepair)
  expect([heart.sum.changed, stress.sum.changed]).toEqual([1, 1])
  const read = async () => {
    const { averageHr, maxHr } = await prisma.workout.findUniqueOrThrow({
      where: { id: 'no-sensor' }
    })
    const { stress } = await prisma.wellness.findUniqueOrThrow({ where: { id: 'vr-stress' } })
    return { averageHr, maxHr, stress }
  }
  expect(await read()).toEqual({ averageHr: null, maxHr: 140, stress: null })
  await heart.restore()
  await stress.restore()
  expect(await read()).toEqual({ averageHr: 0, maxHr: 140, stress: -2 })
})

it('moves days of the Thai calendar with their measurements, unless the real day exists', async () => {
  const thai = (day: string) => new Date(`2569-11-${day}T00:00:00Z`)
  await prisma.wellness.createMany({
    data: [
      { id: 'vr-thai', userId, date: thai('04'), weight: 70 },
      { id: 'vr-taken', userId, date: thai('05') },
      { id: 'vr-real', userId, date: new Date('2026-11-05T00:00:00Z') }
    ]
  })
  await prisma.bodyMeasurementEntry.create({
    data: {
      id: 'vr-weight',
      userId,
      recordedAt: thai('04'),
      metricKey: 'weight',
      value: 70,
      unit: 'kg',
      source: 'oauth:app',
      sourceRefType: 'wellness',
      sourceRefId: 'vr-thai'
    }
  })
  const { sum, restore } = await runValueRepair(daysRepair)
  expect(sum.changed).toBe(1)
  const read = async () => [
    (await prisma.wellness.findUniqueOrThrow({ where: { id: 'vr-thai' } })).date,
    (await prisma.bodyMeasurementEntry.findUniqueOrThrow({ where: { id: 'vr-weight' } })).recordedAt
  ]
  const real = new Date('2026-11-04T00:00:00Z')
  expect(await read()).toEqual([real, real])
  await restore()
  expect(await read()).toEqual([thai('04'), thai('04')])
})

it.each([
  [71, 'ft/in', 180],
  [5, 'ft/in', null],
  [508, 'ft/in', null],
  [1, 'cm', null]
])('corrects a height of %i (%s) to %s', async (height, heightUnits, fixed) => {
  await prisma.user.update({ where: { id: userId }, data: { height, heightUnits } })
  await prisma.bodyMeasurementEntry.create({
    data: {
      id: 'vr-height',
      userId,
      recordedAt: date,
      metricKey: 'height',
      value: height,
      unit: 'cm',
      source: 'profile_manual'
    }
  })
  const { restore } = await runValueRepair(heightsRepair)
  const read = async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
    const entry = await prisma.bodyMeasurementEntry.findUniqueOrThrow({
      where: { id: 'vr-height' }
    })
    return [user.height, entry.isDeleted ? null : entry.value]
  }
  expect(await read()).toEqual([fixed, fixed])
  await restore()
  expect(await read()).toEqual([height, height])
})

it('clears work that is energy burned or weight lifted', async () => {
  await workout('ridden', { source: 'strava', kilojoules: 700 })
  await workout('kept', { source: 'strava', kilojoules: 1800 })
  await workout('whoop-copy', {
    source: 'whoop',
    kilojoules: 1800,
    isDuplicate: true,
    duplicateOf: 'kept'
  })
  await workout('lifted', { source: 'hevy', kilojoules: 5200 })
  await workout('typed', {
    source: 'hevy',
    kilojoules: 300,
    manuallyEditedFields: ['kilojoules']
  })
  const work = async () =>
    Object.fromEntries(
      (await prisma.workout.findMany({ where: { userId } })).map((w) => [w.id, w.kilojoules])
    )
  const before = await work()

  const { restore } = await runValueRepair(workRepair)
  expect(await work()).toEqual({
    ridden: 700,
    kept: null,
    'whoop-copy': null,
    lifted: null,
    typed: 300
  })
  await restore()
  expect(await work()).toEqual(before)
})

it('corrects Polar start times that were stored without their offset', async () => {
  const polar = (id: string, day: string, offset: unknown) =>
    workout(id, {
      source: 'polar',
      date: new Date(day),
      rawJson: { start_time: '2026-11-03T00:30:15', start_time_utc_offset: offset }
    })
  await polar('local', '2026-11-03T00:30:15Z', 120)
  await polar('west', '2026-11-03T00:30:15Z', -300)
  await polar('right', '2026-11-02T22:30:15Z', 120)
  await polar('utc', '2026-11-03T00:30:15Z', 0)
  await polar('unknown', '2026-11-03T00:30:15Z', null)
  const start = async (id: string) =>
    (await prisma.workout.findUniqueOrThrow({ where: { id } })).date.toISOString()

  const { sum, restore } = await runValueRepair(polarStartsRepair)
  expect(sum.changed).toBe(2)
  expect(await start('local')).toBe('2026-11-02T22:30:15.000Z')
  expect(await start('west')).toBe('2026-11-03T05:30:15.000Z')
  expect(await polarStartsRepair.find(prisma, userId)).toEqual([])
  await restore()
  expect(await start('local')).toBe('2026-11-03T00:30:15.000Z')
  expect(await start('west')).toBe('2026-11-03T00:30:15.000Z')
})
