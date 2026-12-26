import { beforeEach, describe, expect, it, vi } from 'vitest'

import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { queueWorkoutInsightEmail } from '../../../../../server/utils/workout-insight-email'

const db = vi.hoisted(() => ({ saved: [] as string[], isPlanFailing: false }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    // Keeps what the callback saved only when it succeeds.
    $transaction: vi.fn(async (run: any) => {
      const pending: string[] = []
      const result = await run({
        workout: {
          create: async ({ data }: any) => {
            pending.push('workout')
            return { id: 'w1', ...data }
          }
        },
        plannedWorkout: {
          update: async ({ where }: any) => {
            if (db.isPlanFailing) throw new Error('plan update failed')
            pending.push(`completed ${where.id} of ${where.userId}`)
            return { date: new Date('2026-07-28') }
          }
        }
      })
      db.saved.push(...pending)
      return result
    }),
    workout: { create: vi.fn() }
  }
}))
vi.mock('../../../../../server/utils/workout-insight-email', () => ({
  queueWorkoutInsightEmail: vi.fn(async () => db.saved.push('email'))
}))
vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))

const data = { userId: 'user-1', plannedWorkoutId: 'p1' } as any

describe('creating a workout that completes its plan', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.saved = []
    db.isPlanFailing = false
  })

  it('saves both together and starts the jobs afterwards', async () => {
    await workoutRepository.create(data, { completePlanned: true })

    expect(db.saved).toEqual(['workout', 'completed p1 of user-1', 'email'])
  })

  it('saves and queues nothing when the plan cannot be updated', async () => {
    db.isPlanFailing = true

    await expect(workoutRepository.create(data, { completePlanned: true })).rejects.toThrow()

    expect(db.saved).toEqual([])
    expect(queueWorkoutInsightEmail).not.toHaveBeenCalled()
  })

  it('saves and queues nothing when the stored plan is refused', async () => {
    const checkPlan = vi.fn(() => {
      throw new Error('another day')
    })

    await expect(
      workoutRepository.create(data, { completePlanned: true, checkPlan })
    ).rejects.toThrow('another day')

    expect(checkPlan).toHaveBeenCalledWith({ date: new Date('2026-07-28') })
    expect(db.saved).toEqual([])
  })
})
