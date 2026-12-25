// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { expect, it, vi } from 'vitest'

import PowerCurveChart from '../../../../app/components/PowerCurveChart.vue'

vi.mock('vue-chartjs', () => ({
  Line: defineComponent({ name: 'Line', props: ['data'], template: '<canvas />' })
}))
vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => `[${key}]`) })
}))

const curve = (watts: number) => ({
  current: [{ duration: 60, watts }],
  allTime: [{ duration: 60, watts }]
})

it('ignores the late answer for an earlier sport', async () => {
  const answers: ((value: unknown) => void)[] = []
  vi.stubGlobal(
    '$fetch',
    vi.fn(() => new Promise((resolve) => answers.push(resolve)))
  )
  const wrapper = await mountSuspended(PowerCurveChart, { props: { days: 90, sport: 'Ride' } })
  const calls = answers.length
  await wrapper.setProps({ sport: 'Run' })

  answers[calls]!(curve(222))
  await flushPromises()
  answers[calls - 1]!(curve(111))
  await flushPromises()

  expect(wrapper.text()).toContain('222')
  expect(wrapper.text()).not.toContain('111')
  vi.unstubAllGlobals()
})
