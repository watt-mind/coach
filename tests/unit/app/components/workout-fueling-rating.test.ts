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

it('takes no second rating while the first one is being saved', async () => {
  let finish = () => {}
  const fetchMock = Object.assign(
    vi.fn(() => new Promise<void>((resolve) => (finish = resolve))),
    { raw: vi.fn(async () => ({ _data: null })) }
  )
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(WorkoutFueling, {
    props: { workout: { id: 'w1' }, estimate: null, plannedKilojoules: null }
  })
  const buttons = wrapper.findAll('fieldset button')
  await buttons[1]!.trigger('click')
  await buttons[4]!.trigger('click')
  expect(fetchMock).toHaveBeenCalledOnce()
  expect(buttons[4]!.attributes('disabled')).toBeDefined()

  finish()
  await vi.waitFor(() => expect(buttons[4]!.attributes('disabled')).toBeUndefined())
})
