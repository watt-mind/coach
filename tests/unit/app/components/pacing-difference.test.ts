// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import PacingAnalysis from '../../../../app/components/PacingAnalysis.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const { ref } = await import('vue')
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: ref((key: string) => key) })
  }
})
mockNuxtImport('useUserStore', () => () => ({ profile: { distanceUnits: 'Miles' } }))

afterEach(() => vi.unstubAllGlobals())

describe('pacing difference for a Miles athlete', () => {
  it('is given per mile, like the two halves', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        pacingStrategy: { firstHalfPace: 300, secondHalfPace: 330, paceDifference: 30 }
      })
    )
    const wrapper = await mountSuspended(PacingAnalysis, {
      props: { workoutId: 'w1' },
      shallow: true
    })
    await flushPromises()

    expect(wrapper.text()).toContain('+48.3 s')
  })
})
