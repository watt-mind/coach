// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import PlannedWorkoutModal from '../../../app/components/PlannedWorkoutModal.vue'

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: addToast }))

vi.mock('@tolgee/vue', () => {
  const translate = (key: string) => key
  return {
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

vi.stubGlobal('$fetch', async (_url: string, options: any = {}) =>
  options.method === 'DELETE' ? { success: true, syncStatus: 'pending' } : {}
)

describe('deleting a planned workout while Intervals.icu does not answer (CW-1222)', () => {
  it('says that it is still to be removed there', async () => {
    const modal = await mountSuspended(PlannedWorkoutModal, {
      shallow: true,
      props: { modelValue: false, plannedWorkout: { id: 'w1' } } as any
    })

    await (modal.vm as any).executeDelete()

    expect(addToast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ description: 'toast_removal_pending_desc' })
    )
    expect(modal.emitted('deleted')).toHaveLength(1)
  })
})
