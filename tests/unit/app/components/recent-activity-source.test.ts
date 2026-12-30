// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import RowCompact from '../../../../app/components/dashboard/activity/RowCompact.vue'

vi.mock('@tolgee/vue', async () => {
  const { default: workout } = await import('../../../../app/i18n/de/workout.json')
  return {
    useTranslate: (namespace: string) => ({
      t: computed(
        () => (key: string) =>
          namespace === 'workout' && key === 'source_manual' ? workout.source_manual : key
      )
    }),
    useTolgee: () => computed(() => ({ getLanguage: () => 'de' }))
  }
})

it.each([
  ['manual', 'manual', 'Manuell erfasst'],
  ['fit_file', 'fit_file', 'FIT'],
  ['fit_file', 'Bergsport', 'Bergsport']
])('shows the workout credit for %s with source name %s', async (source, sourceName, label) => {
  const wrapper = await mountSuspended(RowCompact, {
    shallow: true,
    props: {
      item: { type: 'workout', source, sourceName, title: 'Hafenrunde', icon: 'i-ph-bike' },
      dateLabel: 'Heute'
    }
  })
  expect(wrapper.text()).toContain(label)
})
