// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import WorkoutFueling from '../../../../app/components/workouts/detail/WorkoutFueling.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

it('sends only the stomach rating and tells the page about it', async () => {
  const fetchMock = Object.assign(
    vi.fn(async () => ({})),
    { raw: vi.fn(async () => ({ _data: null })) }
  )
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(WorkoutFueling, {
    props: {
      workout: { id: 'w1', customMetrics: { sauna: 1 } },
      estimate: null,
      plannedKilojoules: null
    }
  })
  await wrapper.findAll('fieldset button')[4]!.trigger('click')
  await vi.waitFor(() => expect(wrapper.emitted('rated')).toEqual([[5]]))
  expect(fetchMock).toHaveBeenCalledWith('/api/workouts/w1', {
    method: 'PATCH',
    body: { customMetrics: { stomachFeel: 5 } }
  })
})
