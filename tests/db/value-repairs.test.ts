import { afterAll, beforeEach, expect, it } from 'vitest'
import { doneSessionsRepair } from '../../cli/backfill/done-sessions'
import { garminWorkRepair } from '../../cli/backfill/garmin-work'
import { applyValueRepair, restoreValues, type ValueStep } from '../../cli/backfill/value-repair'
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
    failed: 0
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
