// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import ZoneEditor from '../../../../../app/components/profile/ZoneEditor.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const inUnit = (unit: string, meters: number) => ({
  displayUnits: unit,
  formatValue: (value: any) => {
    const seconds = Math.round(meters / value)
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  },
  parseValue: (text: string) => {
    const [minutes, seconds] = text.split(':').map(Number)
    return meters / (minutes! * 60 + seconds!)
  }
})

it('shows and keeps an untouched limit after the unit changes (CW-1346)', async () => {
  const wrapper = await mountSuspended(ZoneEditor, {
    shallow: true,
    props: {
      modelValue: [{ name: 'Z1', min: 2.5, max: 1000 / 300 }],
      title: 'Pace',
      units: 'm/s',
      icon: 'i-ph-gauge-bold',
      ...inUnit('/km', 1000)
    }
  })
  const vm = wrapper.vm as any
  expect(vm.getDraftValue(0, 'max')).toBe('5:00')

  await wrapper.setProps(inUnit('/mi', 1609.344))
  expect(vm.getDraftValue(0, 'max')).toBe('8:03')
  vm.commitDraftValue(0, 'max')

  expect(wrapper.emitted('update:modelValue')).toBeUndefined()
})
