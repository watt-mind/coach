// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { expect, it, vi } from 'vitest'
import StreamChartModal from '../../../../app/components/charts/streams/StreamChartModal.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))

it('weighs the average of a stream by the seconds each reading covers', async () => {
  const time = Array.from({ length: 60 }, (_, i) => i)
  const later = Array.from({ length: 40 }, (_, i) => 64 + i * 5)
  const watts = [...time.map(() => 100), ...later.map(() => 300)]
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => ({ streams: { time: [...time, ...later], watts } }))
  )
  const wrapper = await mountSuspended(StreamChartModal, {
    props: { workoutId: 'w1', streamKey: 'watts', title: 'Power', open: true },
    global: { stubs: { BaseStreamChart: true, UModal: true } }
  })

  await vi.waitFor(() => expect((wrapper.vm as any).average).toMatch(/^253[.,]8$/))
})
