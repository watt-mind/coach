// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, defineComponent } from 'vue'
import { expect, it, vi } from 'vitest'
import RadarChart from '../../../../app/components/RadarChart.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
vi.mock('vue-chartjs', () => ({
  Radar: defineComponent({ name: 'Radar', props: ['data'], template: '<canvas />' })
}))

it('leaves out a dimension without a score instead of drawing 0', async () => {
  const wrapper = await mountSuspended(RadarChart, {
    props: { type: 'workout', scores: { overall: 8, execution: null } }
  })

  const [dataset] = wrapper.findComponent({ name: 'Radar' }).props('data').datasets
  expect(dataset.data).toEqual([8, null, null, null, null])
})
