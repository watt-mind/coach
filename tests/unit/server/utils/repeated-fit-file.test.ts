import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findWorkoutOfRepeatedFitFile } from '../../../../server/utils/repeated-fit-file'

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), findByWorkoutId: vi.fn() }))
vi.mock('../../../../server/utils/db', () => ({
  prisma: { workout: { findMany: mocks.findMany } }
}))
vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findByWorkoutId: mocks.findByWorkoutId }
}))

const date = new Date('2026-06-01T06:00:00.000Z')
const recordsAt = (times: number[], heartRates = times.map((_, i) => 140 + i * 5)) =>
  times.map((second, i) => ({
    timestamp: new Date(date.getTime() + second * 1000),
    elapsed_time: second,
    heart_rate: heartRates[i]
  }))

describe('a recording whose clock was set back', () => {
  const time = [0, 1, 2, 5, 3, 4]
  beforeEach(() => {
    mocks.findMany.mockResolvedValue([
      { id: 'stored', date, manuallyEditedFields: [], fitFile: { createdAt: date } }
    ])
    mocks.findByWorkoutId.mockResolvedValue({
      time,
      heartrate: time.map((_, i) => 140 + i * 5)
    })
  })
  const find = (records: object[]) =>
    findWorkoutOfRepeatedFitFile('user', [{ summary: { date }, records }])

  it('is recognized when it arrives again', async () => {
    await expect(find(recordsAt(time))).resolves.toBe('stored')
  })

  it('is told apart by its samples', async () => {
    await expect(find(recordsAt(time, [150, 90, 90, 90, 90, 90]))).resolves.toBeNull()
  })
})
