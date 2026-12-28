// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import SetupProgressCard from '../../../../app/components/dashboard/SetupProgressCard.vue'

vi.mock('@tolgee/vue', async (original) => ({
  ...(await original<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const mountCard = (status: Record<string, unknown>) =>
  mountSuspended(SetupProgressCard, {
    props: {
      status: {
        importState: 'ready',
        insightState: 'waiting',
        hasIntegration: true,
        workoutCount: 0,
        wellnessCount: 0,
        ...status
      } as any
    }
  })

describe('SetupProgressCard', () => {
  it.each([
    [{ hasIntegration: false, importState: 'idle' }, 'setup_progress_connect_title'],
    [{ isImporting: true }, 'setup_progress_importing_title'],
    [{ importState: 'failed' }, 'setup_progress_failed_title'],
    [{ importState: 'empty' }, 'setup_progress_empty_title'],
    [{ insightState: 'needs_workouts' }, 'setup_insight_needs_workouts_title'],
    [{ insightState: 'running' }, 'setup_progress_analysis_title'],
    [{ insightState: 'off' }, 'setup_insight_off_title'],
    [{ insightState: 'ready' }, 'setup_progress_insight_ready_title']
  ])('says where the setup is for %o', async (status, title) => {
    const card = await mountCard(status)

    expect(card.find('h2').text()).toBe(title)
  })

  it('claims that an analysis runs only while one runs, and offers to repeat a failed one', async () => {
    const card = await mountCard({ insightState: 'failed' })

    expect(card.text()).not.toContain('setup_progress_analysis')
    const retry = card.findAll('button').find((b) => b.text() === 'setup_insight_retry')
    await retry!.trigger('click')
    expect(card.emitted('start-insight')).toEqual([[true]])
  })

  it('warns about a failed service while the others deliver, and offers a retry', async () => {
    const card = await mountCard({
      insightState: 'ready',
      workoutCount: 3,
      failedProviders: ['oura']
    })

    expect(card.find('[data-testid="partial-import"]').exists()).toBe(true)
    const retry = card.findAll('button').find((b) => b.text() === 'setup_progress_retry_sync')
    await retry!.trigger('click')
    expect(card.emitted('sync')).toHaveLength(1)
  })
})
