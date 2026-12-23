import './init'
import { task } from '@trigger.dev/sdk/v3'
import { analyzeWellness } from '../server/utils/services/wellness-analysis'
import { userAnalysisQueue } from './queues'
import { registerTaskHandler } from '../server/utils/task-registry'
import { BACKGROUND_AI_RETRY, type TaskAttemptContext } from '../server/utils/task-retry'

type AnalyzeWellnessPayload = { wellnessId: string; userId: string }

export async function runAnalyzeWellness(
  payload: AnalyzeWellnessPayload,
  context?: TaskAttemptContext
) {
  return analyzeWellness(payload.wellnessId, payload.userId, context)
}

registerTaskHandler('analyze-wellness', runAnalyzeWellness)

export const analyzeWellnessTask = task({
  id: 'analyze-wellness',
  retry: BACKGROUND_AI_RETRY,
  queue: userAnalysisQueue,
  maxDuration: 300,
  run: runAnalyzeWellness
})
