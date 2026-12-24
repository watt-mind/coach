import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import { normalizeTSS } from '../../../../server/utils/normalize-tss'

const state = vi.hoisted(() => ({ heartrate: [] as number[] }))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findUnique: vi.fn(async () => ({
        id: 'w-1',
        source: 'fit_file',
        durationSec: 3600,
        tss: null,
        trimp: null,
        hrLoad: null
      })),
      update: vi.fn()
    },
    user: { findUnique: vi.fn(async () => ({ ftp: null, maxHr: 190, restingHr: 50 })) }
  }
}))

vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout: any) => ({
    ...workout,
    streams: { heartrate: state.heartrate }
  }))
}))

vi.mock('../../../../server/utils/repositories/userRepository', () => ({ userRepository: {} }))

const hrLoad = async (heartrate: number[]) => {
  state.heartrate = heartrate
  vi.mocked(prisma.workout.update).mockClear()
  await normalizeTSS('w-1', 'user-1')
  return vi
    .mocked(prisma.workout.update)
    .mock.calls.map(([call]) => (call.data as any).hrLoad)
    .find((value) => value !== undefined)
}

describe('normalizeTSS heart-rate load', () => {
  beforeEach(() => vi.spyOn(console, 'log').mockImplementation(() => {}))

  it('leaves sensor gaps out of the average heart rate', async () => {
    const complete = await hrLoad([150, 150, 150, 150])

    expect(complete).toBeGreaterThan(0)
    expect(await hrLoad([150, 0, 0, 150])).toBe(complete)
  })
})
