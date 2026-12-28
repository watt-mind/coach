// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import ReportConfigModal from '../../../../app/components/ReportConfigModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({
    t: computed(() => (key: string, params?: object) => `${key} ${JSON.stringify(params ?? {})}`)
  }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

// Shifts the days only when run with a zone west of UTC
describe(`custom report date summary (TZ=${process.env.TZ})`, () => {
  it('names the selected days', async () => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
    const wrapper = await mountSuspended(ReportConfigModal, {
      global: {
        stubs: { UModal: { template: '<div><slot name="body" /><slot name="content" /></div>' } }
      }
    })
    const vm = wrapper.vm as any
    Object.assign(vm.config, {
      timeframeType: 'range',
      startDate: '2026-03-08',
      endDate: '2026-03-10'
    })
    await nextTick()

    expect(vm.configSummary).toContain('Mar 8, 2026')
    expect(vm.configSummary).toContain('Mar 10, 2026')

    // The page closes the dialog, once the report has started
    vm.handleGenerate()
    expect(wrapper.emitted('generate')).toHaveLength(1)
    expect(wrapper.emitted('close')).toBeUndefined()
    vi.unstubAllGlobals()
  })
})
