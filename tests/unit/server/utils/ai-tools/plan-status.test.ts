import { it, expect, vi } from 'vitest'
import { planningTools } from '../../../../../server/utils/ai-tools/planning'
const { list } = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { plannedWorkout: { count: async () => 3 } }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { list }
}))
it('distinguishes a session done without a recording, a linked one and a skipped one', async () => {
  const date = new Date('2026-03-08')
  const rows = [
    { id: 'swim', date, completed: true, completionStatus: 'PENDING', completedWorkouts: [] },
    {
      id: 'run',
      date,
      completed: false,
      completionStatus: 'PENDING',
      completedWorkouts: [{ id: 'activity' }]
    },
    { id: 'ride', date, completed: false, completionStatus: 'SKIPPED', completedWorkouts: [] }
  ]
  list.mockResolvedValue(rows)
  const tools = planningTools('runner', 'America/Denver', {} as any)
  const range = { start_date: '2026-03-08', end_date: '2026-03-08' }
  const results = [
    await tools.get_planned_workouts.execute!(range, {} as any),
    await tools.search_planned_workouts.execute!({ ...range, query: '' }, {} as any)
  ]
  for (const result of results) {
    if (!('workouts' in result)) throw new Error('Expected planned workouts')
    expect(result.workouts.map((w) => w.completion_status)).toEqual([
      'COMPLETED',
      'COMPLETED',
      'SKIPPED'
    ])
  }
  for (const [, args] of list.mock.calls)
    expect(args.select.completedWorkouts.where).toEqual({ isDuplicate: false })
})
