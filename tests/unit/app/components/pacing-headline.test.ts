// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import PacingAnalysis from '../../../../app/components/PacingAnalysis.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => `[${key}]`) })
}))

describe('the pace headline of the pacing card', () => {
  it('is over the moving time when the stored pace includes a stop', async () => {
    const wrapper = await mountSuspended(PacingAnalysis, {
      props: {
        workoutId: 'w1',
        activityType: 'Run',
        streamData: { avgPacePerKm: 6, pacingStrategy: { strategy: 'even' } },
        movingTimeSec: 3000,
        distanceMeters: 10000
      }
    })

    expect(wrapper.text()).toContain('5:00')
    expect(wrapper.text()).not.toContain('6:00')
  })
})
