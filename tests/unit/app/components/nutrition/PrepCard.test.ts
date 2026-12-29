// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'

import PrepCard from '../../../../../app/components/nutrition/PrepCard.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

describe('PrepCard gut training', () => {
  it.each([
    [true, 60, true],
    [true, 0, false],
    [false, 60, false]
  ])('session intent %s with %s g shows it: %s', async (isGutTraining, carbs, shown) => {
    const wrapper = await mountSuspended(PrepCard, {
      shallow: true,
      props: {
        fuelingPlan: { windows: [{ type: 'INTRA_WORKOUT', targetCarbs: carbs }] },
        fuelState: 3,
        isGutTraining
      }
    })

    expect((wrapper.vm as any).isGutSession).toBe(shown)
  })
})
