// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref, watch } from 'vue'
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

vi.mock('../../../../../app/composables/useServerMessage', () => ({
  useServerMessage: () => ({ serverError: () => '' })
}))

vi.mock('@nuxt/ui/runtime/composables/useToast.js', () => ({
  useToast: () => ({ add: vi.fn() })
}))

vi.stubGlobal('defineNuxtPlugin', (plugin: unknown) => plugin)
const { press } = await import('../../../../../app/plugins/press')

it('links a workout with keyboard-focusable choices (CW-1224)', async () => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  const fetch = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  const wrapper = mount(WorkoutMatcher, {
    props: {
      completedWorkouts: [
        { id: 'done', title: 'Ride', date: '2026-06-10T17:00:00Z', source: 'completed' }
      ],
      plannedWorkouts: [
        { id: 'plan', title: 'Endurance', date: '2026-06-10', source: 'planned' },
        { id: 'other', title: 'Another day', date: '2026-06-09', source: 'planned' }
      ]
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
  // Only plans of the day of the workout can be linked.
  expect(wrapper.text()).not.toContain('Another day')
  await link!.trigger('click')
  await flushPromises()

  expect(fetch).toHaveBeenCalledWith('/api/workouts/done/link', {
    method: 'POST',
    timeout: 60_000,
    body: { plannedWorkoutId: 'plan', expectUnlinked: true }
  })
})

it('forgets a chosen workout that a reload no longer offers', async () => {
  const fetch = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  const done = { id: 'done', title: 'Ride', date: '2026-06-10T17:00:00Z', source: 'completed' }
  const plan = { id: 'q', title: 'Endurance', date: '2026-06-10', source: 'planned' }
  const wrapper = mount(WorkoutMatcher, {
    props: { completedWorkouts: [done], plannedWorkouts: [plan] },
    global: { directives: { press }, stubs: { UButton: true } }
  })
  const vm = wrapper.vm as any
  vm.selectedCompleted = done
  vm.selectedPlanned = plan

  await wrapper.setProps({ plannedWorkouts: [{ ...plan }] })
  expect(vm.selectedPlanned).toEqual(plan)

  // Linked on another device meanwhile.
  await wrapper.setProps({ completedWorkouts: [] })
  await vm.matchWorkouts()
  expect(fetch).not.toHaveBeenCalled()
})
