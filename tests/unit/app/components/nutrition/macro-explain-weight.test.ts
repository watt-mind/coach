// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import MacroExplainModal from '../../../../../app/components/nutrition/MacroExplainModal.vue'

vi.mock('@tolgee/vue', async (original) => ({
  ...(await original<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const mountModal = () =>
  mountSuspended(MacroExplainModal, {
    props: {
      modelValue: true,
      label: 'Protein',
      actual: 0,
      target: 120,
      unit: 'g',
      fuelState: 1,
      settings: {},
      weight: 75
    },
    global: { stubs: { UModal: { template: '<div><slot name="body" /></div>' } } }
  })

describe('MacroExplainModal', () => {
  it('says that the weight is assumed only while none is known', async () => {
    const store = useUserStore()
    store.profile = { weight: null } as any
    const unknown = await mountModal()
    expect(unknown.find('[data-testid="assumed-weight"] a').attributes('href')).toContain(
      '/profile/settings'
    )
    expect(unknown.text()).toContain('item_weight_assumed_desc')

    store.profile = { weight: 75 } as any
    const known = await mountModal()
    expect(known.find('[data-testid="assumed-weight"]').exists()).toBe(false)
  })
})
