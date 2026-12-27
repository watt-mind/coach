import { expect, it, vi } from 'vitest'
import { workoutTools } from '../../../../../server/utils/ai-tools/workouts'
import { getToolResultError } from '../../../../../server/utils/chat/tool-execution'
vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))
it('reports unavailable stream access as a refusal and names the supported alternative', async () => {
  const tool = workoutTools('runner', 'America/Denver', {} as any).get_workout_streams
  const result = await tool.execute!(
    { workout_id: 'ride', include_streams: ['watts'], sample_rate: 5 },
    {} as any
  )
  expect(getToolResultError(result)).toContain('get_workout_details')
  expect(tool.description).toContain('get_workout_details')
})
