// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import DashboardHydrationQuickCard from '../../../../app/components/dashboard/HydrationQuickCard.vue'

const add = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) })
}))

it('reports a failed entry from yesterday without rolling back today’s total', async () => {
  const pending = Promise.withResolvers<never>()
  vi.stubGlobal('$fetch', () => pending.promise)
  try {
    const card = mount(DashboardHydrationQuickCard, {
      props: {
        embedded: true,
        showHeader: false,
        settings: {},
        date: '2026-07-31',
        nutrition: { waterMl: 1500 }
      },
      global: { stubs: { UButton: { template: '<button><slot /></button>' } } }
    })
    await card.get('button').trigger('click')
    await card.setProps({ date: '2026-08-01', nutrition: { waterMl: 500 } })
    pending.reject(new Error('offline'))
    await flushPromises()
    expect(card.text()).toContain('0.5 L')
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
    card.unmount()
  } finally {
    vi.unstubAllGlobals()
  }
})
