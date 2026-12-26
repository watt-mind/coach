// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import WorkoutMatcher from '../../../../../app/components/workouts/WorkoutMatcher.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) })
}))

vi.mock('../../../../../app/composables/useFormat', () => ({
  useFormat: () => ({ timezone: { value: 'UTC' } })
}))
vi.mock('../../../../../app/composables/useLocalizedDate', () => ({
  useLocalizedDate: () => ({ formatLocalizedDate: () => 'Jun 10' })
}))

vi.mock('@nuxt/ui/runtime/composables/useToast.js', () => ({
  useToast: () => ({ add: vi.fn() })
}))

vi.stubGlobal('defineNuxtPlugin', (plugin: unknown) => plugin)
const { press } = await import('../../../../../app/plugins/press')

it('links a workout with keyboard-focusable choices (CW-1224)', async () => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  const fetch = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  const wrapper = mount(WorkoutMatcher, {
    props: {
      completedWorkouts: [{ id: 'done', title: 'Ride', date: '2026-06-10' }],
      plannedWorkouts: [{ id: 'plan', title: 'Endurance', date: '2026-06-10' }]
    },
    global: {
      directives: { press },
      stubs: {
        UButton: { props: ['disabled'], template: '<button :disabled="disabled"><slot/></button>' }
      }
    }
  })

  const buttons = wrapper.findAll('[role="button"], button')
  const [completed, planned] = buttons
  const link = buttons.at(-1)
  for (const choice of [completed!, planned!]) {
    expect(choice.attributes('aria-pressed')).toBe('false')
    await choice.trigger('keydown', { key: 'Enter' })
    expect(choice.attributes('aria-pressed')).toBe('true')
  }
  await link!.trigger('click')
  await flushPromises()

  expect(fetch).toHaveBeenCalledWith('/api/workouts/done/link', {
    method: 'POST',
    body: { plannedWorkoutId: 'plan' }
  })
})
