import { it, expect, vi } from 'vitest'
import { workoutTools } from '../../../../../server/utils/ai-tools/workouts'
import { getStressScoreFields } from '../../../../../shared/training-load'
const { getById } = vi.hoisted(() => ({ getById: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getById }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: async (workout: any) => ({ ...workout, streams: null })
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: async () => ({ ftp: 250 }) }
}))
const tools = workoutTools('runner', 'America/Denver', {} as any)
it('reports the same load for a ride in details and in the list', async () => {
  const row = {
    id: 'ride',
    title: 'Tempo',
    type: 'Ride',
    date: new Date('2026-03-09T01:00Z'),
    tss: null,
    trainingLoad: 72
  }
  getById.mockResolvedValueOnce(row)
  expect(await tools.get_workout_details.execute!({ workout_id: row.id }, {} as any)).toMatchObject(
    { date: '2026-03-08', ...getStressScoreFields(row) }
  )
})

it('continues an in-progress analysis without starting another job', async () => {
  getById.mockResolvedValueOnce({
    id: 'ride',
    aiAnalysisStatus: 'PROCESSING',
    updatedAt: new Date()
  })
  expect(await tools.analyze_activity.execute!({ workout_id: 'ride' }, {} as any)).toMatchObject({
    queued: false,
    job_id: 'ride'
  })
})
