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

  it('shows the base of the fuel state and every factor on top of it', async () => {
    const wrapper = await mountModal()
    // 75 kg x 3.25 g/kg x 1.4
    await wrapper.setProps({
      label: 'Carbs',
      target: 341,
      settings: { carbScalingFactor: 1.4 }
    })

    expect(wrapper.text()).toContain('3.25 g/kg')
    expect(wrapper.text()).toContain('× 1.4')
    expect(wrapper.text()).not.toContain('item_carb_other')

    await wrapper.setProps({ target: 400 })
    expect(wrapper.text()).toContain('item_carb_other')
  })
})

it('uses pounds for weight and per-pound targets without changing the daily grams', async () => {
  const store = useUserStore()
  store.profile = { weight: 75, weightUnits: 'Pounds' } as any
  try {
    const wrapper = await mountModal()
    expect(wrapper.text()).toContain('165.3 lbs')
    expect(wrapper.text()).toContain('0.73 g/lb')
    expect(wrapper.text()).not.toContain('g/kg')
    await wrapper.setProps({ label: 'Carbs', target: 300 })
    expect(wrapper.text()).toContain('1.81 g/lb')
    await wrapper.setProps({ label: 'Fat', target: 75 })
    expect(wrapper.text()).toContain('0.45 g/lb')
  } finally {
    store.profile = null
  }
})
