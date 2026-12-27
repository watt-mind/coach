// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import WorkoutTemplatePreview from '../../../../../app/components/workouts/WorkoutTemplatePreview.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))
vi.mock('../../../../../app/components/workouts/planned/StrengthView.vue', () => ({
  default: { render: () => h('div', 'strength view') }
}))
vi.mock('../../../../../app/components/workouts/planned/RideView.vue', () => ({
  default: { render: () => h('div', 'ride view') }
}))

describe('WorkoutTemplatePreview', () => {
  it('shows a strength template as strength, however its type is spelled (CW-1505)', async () => {
    const wrapper = await mountSuspended(WorkoutTemplatePreview, {
      props: {
        template: {
          title: 'Legs',
          type: 'Strength Training',
          durationSec: 1800,
          structuredWorkout: { exercises: [{ name: 'Squat' }] }
        }
      }
    })

    expect(wrapper.text()).toContain('strength view')
    expect(wrapper.text()).not.toContain('ride view')
  })
})
