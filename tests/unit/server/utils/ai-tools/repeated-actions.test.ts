import { expect, it, vi } from 'vitest'
import { wrapChatToolsForExecution } from '../../../../../server/utils/chat/tool-execution'
import { nutritionTools } from '../../../../../server/utils/ai-tools/nutrition'
import { memoryTools } from '../../../../../server/utils/ai-tools/memory'
import { recommendationTools } from '../../../../../server/utils/ai-tools/recommendations'
const { change, remember, forget, dismiss } = vi.hoisted(() => ({
  change: vi.fn(async () => ({ id: 'meal' })),
  remember: vi.fn(async () => ({ created: true, memory: { id: 'm' } })),
  forget: vi.fn(async () => ({ id: 'm' })),
  dismiss: vi.fn(async () => ({ success: true }))
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { updatePlanMealStatus: change }
}))
vi.mock('../../../../../server/utils/services/userMemoryService', () => ({
  buildMemoryCandidate: (value: unknown) => value,
  userMemoryService: { saveMemory: remember, updateMemory: forget }
}))
vi.mock('../../../../../server/utils/recommendation-actions', () => ({
  dismissRecommendation: dismiss
}))
it.each([
  ['complete_planned_meal', { meal_id: 'meal', action: 'unlock' }, change],
  ['swap_planned_meal', { meal_id: 'meal', meal: { title: 'Rice', carbs: 60 } }, change],
  ['remember_memory', { content: 'Use miles', scope: 'GLOBAL' }, remember],
  ['forget_memory', { memoryId: 'm' }, forget],
  ['dismiss_recommendation', { recommendation_id: 'rec', source: 'profile' }, dismiss]
] as const)('executes a repeated %s only once per conversation turn', async (name, args, save) => {
  vi.clearAllMocks()
  const tools = wrapChatToolsForExecution({
    ...nutritionTools('runner', 'America/Denver', {} as any),
    ...memoryTools('runner', 'room'),
    ...recommendationTools('runner', 'America/Denver')
  })
  const call = (toolCallId: string) => tools[name]!.execute!(args, { toolCallId })
  await Promise.all([call('one'), call('two')])
  expect(save).toHaveBeenCalledTimes(1)
})
