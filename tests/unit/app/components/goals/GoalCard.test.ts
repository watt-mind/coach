// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { expect, it, vi } from 'vitest'

import GoalCard from '../../../../../app/components/goals/GoalCard.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${Object.values(params).join(' | ')}` : key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})

const mountGoal = (goal: Record<string, unknown>) =>
  mountSuspended(GoalCard, {
    props: { goal: { id: 'goal-1', title: 'A goal', type: 'PERFORMANCE', ...goal } }
  })

it.each([
  ['weight', { metric: 'weight_kg', startValue: 75, currentValue: 72, targetValue: 70 }],
  ['FTP', { metric: 'FTP (Watts)', startValue: 250, currentValue: 262, targetValue: 280 }],
  [
    'FTP without the word in its title',
    {
      title: 'Get stronger',
      metric: 'ftp_watts',
      startValue: 250,
      currentValue: 262,
      targetValue: 280
    }
  ],
  [
    'suggested FTP',
    {
      title: 'Raise FTP',
      metric: 'ftp_watts',
      startValue: 250,
      currentValue: 262,
      targetValue: 280
    }
  ]
])('shows how far a %s goal is', async (_name, goal) => {
  const wrapper = await mountGoal(goal)
  expect(wrapper.text()).toContain('card_progress')
  expect(wrapper.find('[role="progressbar"]').exists()).toBe(true)
})

it.each([
  ['pace', { metric: '5k Pace (min/km)', startValue: 5.5, currentValue: 5.5, targetValue: 5 }],
  [
    'body fat',
    {
      type: 'BODY_COMPOSITION',
      metric: 'body_fat',
      startValue: 18,
      currentValue: 72,
      targetValue: 14
    }
  ]
])('shows no progress for a %s goal, whose value is never updated', async (_name, goal) => {
  const wrapper = await mountGoal(goal)
  expect(wrapper.text()).not.toContain('card_progress')
  expect(wrapper.find('[role="progressbar"]').exists()).toBe(false)
})

const weekly = { type: 'CONSISTENCY', metric: 'Workouts', startValue: 1, targetValue: 4 }

it('shows how much of a weekly commitment is done this week', async () => {
  const wrapper = await mountGoal({ ...weekly, currentValue: 3 })
  expect(wrapper.text()).toContain('card_progress_week metric_workouts | 3 | 4')
  expect(wrapper.find('[role="progressbar"]').attributes('aria-valuenow')).toBe('75')
})

it('shows no week for a commitment that has ended', async () => {
  const wrapper = await mountGoal({ ...weekly, currentValue: 3, status: 'COMPLETED' })
  expect(wrapper.text()).not.toContain('card_progress')
})
