// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import PlanAIModal from '../../../../../app/components/plans/PlanAIModal.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ({ value: undefined })
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('offers only workouts that are not completed as anchors (CW-1192)', async () => {
  const workout = { date: '2026-03-16T00:00:00Z', type: 'Ride' }
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockResolvedValue([
      { ...workout, id: 'done', title: 'Finished ride', completed: true },
      { ...workout, id: 'open', title: 'Planned ride', completed: false }
    ])
  )
  const wrapper = await mountSuspended(PlanAIModal, {
    props: { modelValue: false, startDate: '2026-03-16', endDate: '2026-03-22' },
    global: { stubs: { UModal: { template: '<div><slot name="body" /></div>' } } }
  })
  await wrapper.setProps({ modelValue: true })
  await flushPromises()

  expect(wrapper.text()).toContain('Planned ride')
  expect(wrapper.text()).not.toContain('Finished ride')
})
