// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import BaseStreamChart from '../../../../app/components/charts/streams/BaseStreamChart.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))

/** A chart with one sample per 10 pixels. */
const chart = vi.hoisted(() => ({
  canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
  data: { datasets: [{}] },
  // Chart.js only takes a position as it is with `native`
  getElementsAtEventForMode: (event: { x: number }) =>
    'native' in event ? [{ index: Math.round(event.x / 10), datasetIndex: 0 }] : [],
  getDatasetMeta: () => ({ data: [] }),
  setActiveElements: () => {},
  update: () => {}
}))
vi.mock('vue-chartjs', () => ({
  Line: defineComponent({
    setup(_, { expose }) {
      expose({ chart })
      return () => h('canvas')
    }
  })
}))

async function drag(xs: number[], end: 'touchend' | 'touchcancel' = 'touchend') {
  const wrapper = await mountSuspended(BaseStreamChart, {
    props: { labels: Array.from({ length: 50 }, (_, i) => i), dragMode: 'select' }
  })
  const touches = (x: number) => ({ touches: [{ clientX: x, clientY: 0 }] })
  await wrapper.trigger('touchstart', touches(xs[0]!))
  for (const x of xs.slice(1)) await wrapper.trigger('touchmove', touches(x))
  await wrapper.trigger(end, { touches: [] })
  return wrapper.emitted('chart-select')
}

it('selects the part that a finger is drawn over', async () => {
  expect(await drag([100, 200, 300])).toEqual([[[10, 30]]])
  expect(await drag([300, 200, 100])).toEqual([[[10, 30]]])
})

it('only reads the value where a finger stays or the touch is cancelled', async () => {
  expect(await drag([100, 108])).toBeUndefined()
  expect(await drag([100, 300], 'touchcancel')).toBeUndefined()
})
