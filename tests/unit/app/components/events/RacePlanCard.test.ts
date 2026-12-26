// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import RacePlanCard from '../../../../../app/components/events/RacePlanCard.vue'
import { predictRace, thresholdEffort } from '../../../../../shared/race-plan'

vi.mock('@tolgee/vue', async (original) => {
  const { ref } = await import('vue')
  return {
    ...(await original<typeof import('@tolgee/vue')>()),
    useTolgee: () => ref({ getLanguage: () => 'en' }),
    useTranslate: () => ({ t: ref((key: string) => key) })
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
})
it('explains the conservative target without claiming a zero-length run', async () => {
  const prediction = predictRace({
    distanceM: 42195,
    threshold: thresholdEffort(3),
    longestRunM: 0,
    efforts: [],
    now: new Date()
  })
  vi.stubGlobal('$fetch', async () => ({ plan: { prediction, week: [] } }))
  const wrapper = await mountSuspended(RacePlanCard, {
    props: { event: { id: 'e', date: '2027-01-02', updatedAt: '2026-12-26' } }
  })
  await flushPromises()
  expect(wrapper.text()).toContain('race_plan_no_long_run')
  wrapper.unmount()
})
