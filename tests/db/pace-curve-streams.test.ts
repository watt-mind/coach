import { afterAll, beforeAll, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'

const userId = 'pace-curve-user'
const time = [0, 1, 2]

beforeAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({ data: { id: userId, email: 'pace-curve@example.test' } })
  for (const id of ['pace-new', 'pace-old', 'pace-treadmill']) {
    await prisma.workout.create({
      data: {
        id,
        userId,
        type: 'Run',
        date: new Date(),
        title: id,
        durationSec: 2,
        source: 'manual',
        externalId: id
      }
    })
  }
  await workoutStreamRepository.upsert('pace-new', { time, distance: [0, 3.5, 7] } as any)
  await workoutStreamRepository.upsert('pace-treadmill', { time, heartrate: [90, 95, 99] } as any)
  await prisma.workoutStream.create({
    data: { workoutId: 'pace-old', time, distance: [0, 4.5, 9] }
  })
})

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

it('reads the distance of runs from both stream tables, each with its version (CW-1631)', async () => {
  const ids = ['pace-new', 'pace-old', 'pace-treadmill']
  const versions = await workoutStreamRepository.findSeriesVersionsByWorkoutIds(ids, 'distance')
  const streams = await workoutStreamRepository.findDistancesByWorkoutIds(ids)

  expect([...streams.keys()].sort()).toEqual(['pace-new', 'pace-old'])
  expect(streams.get('pace-new')!.distance[2]).toBeCloseTo(7)
  expect(streams.get('pace-old')).toMatchObject({ time, distance: [0, 4.5, 9] })
  expect(Object.fromEntries(versions)).toEqual(
    Object.fromEntries([...streams].map(([id, { version }]) => [id, version]))
  )
  expect((await workoutStreamRepository.findSeriesVersionsByWorkoutIds(ids, 'watts')).size).toBe(0)
})
