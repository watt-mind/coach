import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { getToolsWithContext } from '../../../../../server/utils/ai-tools'
import {
  getChatSkillManifests,
  selectToolsForSkills
} from '../../../../../server/utils/chat/skills'
import { MCP_TOOL_POLICY_BY_NAME } from '../../../../../server/utils/mcp/tool-manifest'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))

describe('tools for finished activities, goals and events (CW-1593)', () => {
  const allTools = getToolsWithContext('user-1', 'UTC', {
    aiRequireToolApproval: false,
    nutritionTrackingEnabled: true
  } as any)

  it.each([
    ['workout_update', ['create_manual_workout', 'delete_workout', 'update_workout_plan_link']],
    ['workout_update', ['search_planned_workouts']],
    [
      'goals',
      ['get_goals_and_events', 'create_goal', 'update_goal', 'create_event', 'update_event']
    ]
  ] as const)('offers %s the tools %j', (skillId, names) => {
    const selected = selectToolsForSkills(allTools, [skillId], { useTools: true })
    expect(Object.keys(selected)).toEqual(expect.arrayContaining([...names]))
  })

  it('does not offer the new tools to outside clients', () => {
    for (const name of ['update_workout_plan_link', ...getChatSkillManifests().goals.toolNames]) {
      expect(MCP_TOOL_POLICY_BY_NAME.has(name)).toBe(false)
    }
  })

  it('has a label for them in every language', () => {
    const names = [
      ...getChatSkillManifests().goals.toolNames,
      ...getChatSkillManifests().workout_update.approvalToolNames
    ]
    for (const language of ['de', 'en', 'es', 'fr', 'hu', 'it', 'ja', 'nl', 'ru', 'zh']) {
      const texts = JSON.parse(readFileSync(`app/i18n/${language}/chat.json`, 'utf8'))
      for (const name of names) expect(texts, language).toHaveProperty(`tool_name_${name}`)
    }
  })
})
