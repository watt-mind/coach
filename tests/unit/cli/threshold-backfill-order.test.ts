import { expect, it, vi } from 'vitest'
import thresholds from '../../../cli/backfill/thresholds'

const calls = vi.hoisted(() => [] as string[])

vi.mock('../../../cli/database', () => ({
  openCliDatabase: () => ({
    prisma: {
      workout: {
        count: async () => 4,
        findMany: async () => [
          { id: 'a1', userId: 'a' },
          { id: 'b1', userId: 'b' },
          { id: 'a2', userId: 'a' },
          { id: 'b2', userId: 'b' }
        ]
      }
    },
    close: vi.fn()
  })
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: async (rows: unknown[]) => rows
}))
vi.mock('../../../server/utils/services/thresholdDetectionService', () => ({
  thresholdDetectionService: {
    detectThresholdIncreases: async ({ id }: { id: string }) => {
      calls.push(`start ${id}`)
      // The older workouts take longer
      await new Promise((resolve) => setTimeout(resolve, id.endsWith('1') ? 20 : 0))
      calls.push(`end ${id}`)
    }
  }
}))

it('takes the workouts of an athlete one by one, and athletes side by side', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(process.stdout, 'write').mockReturnValue(true)

  await thresholds.parseAsync([], { from: 'user' })

  const of = (athlete: string) => calls.filter((call) => call.includes(` ${athlete}`))
  expect(of('a')).toEqual(['start a1', 'end a1', 'start a2', 'end a2'])
  expect(of('b')).toEqual(['start b1', 'end b1', 'start b2', 'end b2'])
  expect(calls.slice(0, 2)).toEqual(['start a1', 'start b1'])
})
