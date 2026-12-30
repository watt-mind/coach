import { beforeEach, describe, expect, it, vi } from 'vitest'
import { workoutStreamRepository } from '../../../../../server/utils/repositories/workoutStreamRepository'
import { getFailFastRedis } from '../../../../../server/utils/shared-lock'
import { getBestPowersByWorkout } from '../../../../../server/utils/analytics/workout-best-powers'

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    findWattsByWorkoutIds: vi.fn(),
    findSeriesVersionsByWorkoutIds: vi.fn()
  }
}))
vi.mock('../../../../../server/utils/shared-lock', () => ({ getFailFastRedis: vi.fn() }))

const { findWattsByWorkoutIds, findSeriesVersionsByWorkoutIds } = vi.mocked(workoutStreamRepository)
const steady = (watts: number) => ({
  watts: Array(60).fill(watts),
  time: Array.from({ length: 60 }, (_, second) => second)
})

let readFields: number
let hash: Record<string, string>
let rides: Record<string, { version: string; watts: number }>

beforeEach(() => {
  vi.clearAllMocks()
  hash = {}
  readFields = 0
  rides = { a: { version: '1', watts: 200 }, b: { version: '1', watts: 300 } }
  vi.mocked(getFailFastRedis).mockResolvedValue({
    hgetall: async () => {
      readFields += Object.keys(hash).length
      return { ...hash }
    },
    hmget: async (_key: string, ...ids: string[]) => {
      readFields += ids.length
      return ids.map((id) => hash[id] ?? null)
    },
    hset: async (_key: string, entries: Record<string, string>) => Object.assign(hash, entries),
    expire: async () => 1
  } as any)
  findSeriesVersionsByWorkoutIds.mockImplementation(
    async (ids) => new Map(ids.filter((id) => rides[id]).map((id) => [id, rides[id]!.version]))
  )
  findWattsByWorkoutIds.mockImplementation(
    async (ids) =>
      new Map(ids.map((id) => [id, { ...steady(rides[id]!.watts), version: rides[id]!.version }]))
  )
})

const best5s = (bests: Map<string, number[]>) =>
  Object.fromEntries([...bests].map(([id, watts]) => [id, watts[0]]))

describe('getBestPowersByWorkout', () => {
  it('reads only the requested power versions from a long cached history', async () => {
    for (let i = 0; i < 4998; i++) hash['old-' + i] = '1|100'
    hash.a = '1|200'
    hash.b = '1|300'
    expect(best5s(await getBestPowersByWorkout('u', ['b', 'yoga', 'a']))).toEqual({
      b: 300,
      a: 200
    })
    expect(best5s(await getBestPowersByWorkout('u', ['yoga']))).toEqual({})
    expect(findWattsByWorkoutIds).not.toHaveBeenCalled()
    expect(readFields).toBe(2)
  })

  it('reads streams only once, and never those of workouts without power', async () => {
    expect(best5s(await getBestPowersByWorkout('u', ['a', 'b', 'yoga']))).toEqual({
      a: 200,
      b: 300
    })
    expect(best5s(await getBestPowersByWorkout('u', ['a', 'b', 'yoga']))).toEqual({
      a: 200,
      b: 300
    })

    expect(findWattsByWorkoutIds.mock.calls).toEqual([[['a', 'b'], { numericJson: true }]])
  })

  it('works out only the workout whose streams were written again', async () => {
    await getBestPowersByWorkout('u', ['a', 'b'])
    rides.b = { version: '2', watts: 250 }

    expect(best5s(await getBestPowersByWorkout('u', ['a', 'b']))).toEqual({ a: 200, b: 250 })
    expect(findWattsByWorkoutIds).toHaveBeenLastCalledWith(['b'], { numericJson: true })
  })

  it('does not work out the same workouts twice for requests at the same time', async () => {
    await Promise.all([
      getBestPowersByWorkout('u', ['a', 'b']),
      getBestPowersByWorkout('u', ['a', 'b'])
    ])

    expect(findWattsByWorkoutIds).toHaveBeenCalledTimes(1)
  })

  it('still answers when Redis is away', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(getFailFastRedis).mockRejectedValue(new Error('ECONNREFUSED'))

    expect(best5s(await getBestPowersByWorkout('u', ['a']))).toEqual({ a: 200 })
  })

  it('does not keep values of an older stream that a failed read fell back to', async () => {
    findWattsByWorkoutIds.mockResolvedValueOnce(
      new Map([['a', { ...steady(150), version: 'older' }]])
    )

    expect(best5s(await getBestPowersByWorkout('u', ['a']))).toEqual({ a: 150 })
    expect(best5s(await getBestPowersByWorkout('u', ['a']))).toEqual({ a: 200 })
  })
})
