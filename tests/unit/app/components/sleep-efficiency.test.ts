// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import { computed } from 'vue'
import Sleep from '../../../../app/components/fitness/SleepAnalysis.vue'
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
it('uses time in bed for efficiency and hides unavailable efficiency', async () => {
  const card = await mountSuspended(Sleep, {
    props: { sleep: { totalSecs: 27000, lightSecs: 21600, deepSecs: 5400, awakeSecs: 1800 } }
  })
  const vm = card.vm as any
  expect(vm.efficiencyPercentage).toBe(93.75)
  expect(Object.values(vm.percentages).reduce<number>((sum, n) => sum + Number(n), 0)).toBeCloseTo(
    100
  )
  await card.setProps({ sleep: { totalSecs: 28800 } })
  expect(card.text()).not.toContain('sleep_efficiency')
})
