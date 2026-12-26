import { describe, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/workouts/[id]/segment-summary.post'

const body = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('readValidatedBody', async (_event: any, parse: any) => parse(body.value))
  vi.stubGlobal('getRouterParam', () => 'w1')
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  return { value: {} as any }
})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'u1' } }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findFirst: vi.fn(async () => ({ id: 'w1', type: 'Run' })) } }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout: any) => ({
    ...workout,
    streams: { time: [0, 5, 10, 15], distance: [0, 50, 100, 150], cadence: [85, 85, 85, 85] }
  }))
}))

const select = (startTime: number, endTime: number) => {
  body.value = { startTime, endTime }
  return (handler as any)({})
}

describe('the summary of a selection on a workout', () => {
  it.each([
    [6, 9, 3, 30],
    [6, 11, 5, 50]
  ])('is measured from %i to %i s', async (start, end, durationSec, distanceMeters) => {
    await expect(select(start, end)).resolves.toMatchObject({ durationSec, distanceMeters })
  })

  it('gives the cadence of a run in steps per minute', async () => {
    await expect(select(0, 15)).resolves.toMatchObject({ averageCadence: 170 })
  })

  it.each([
    [20, 30],
    [7, 7]
  ])('refuses %i to %i s', async (start, end) => {
    await expect(select(start, end)).rejects.toThrow('too short')
  })
})
