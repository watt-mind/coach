// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import SportSettings from '../../../../../app/components/profile/SportSettings.vue'
import ZoneEditor from '../../../../../app/components/profile/ZoneEditor.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const run = { id: 'run', name: 'Run', types: ['Run'], warmupTime: 10 }

async function mount() {
  const wrapper = await mountSuspended(SportSettings, {
    shallow: true,
    props: { settings: [run] }
  })
  return { wrapper, vm: wrapper.vm as any }
}

describe('sport settings form', () => {
  it('opens again with the draft when the page does not save it', async () => {
    const { wrapper, vm } = await mount()
    vm.startEdit(0, run)
    vm.editForm.warmupTime = 25
    vm.saveEdit(0)
    vm.reopenDraft()
    expect(vm.editingIndex).toBe(0)
    expect(vm.editForm.warmupTime).toBe(25)
    vm.saveEdit(0)
    expect((wrapper.emitted('update:settings') as any)[1][0][0].warmupTime).toBe(25)
  })

  it('stores the whole order of a chosen load preference', async () => {
    const { vm } = await mount()
    const form = {
      loadPreference: 'POWER_PACE_HR',
      targetPolicy: { fallbackOrder: ['heartRate', 'pace', 'power', 'rpe'] }
    }
    vm.syncTargetingPolicy(form, 'loadPreference')
    expect(form.targetPolicy.fallbackOrder).toEqual(['power', 'pace', 'heartRate', 'rpe'])
  })

  it('confirms only the sports that were detected', async () => {
    const { wrapper, vm } = await mount()
    vm.pendingDetectedProfile = { weight: 65, ftp: 260, sportSettings: [run] }
    vm.confirmAutodetect()
    expect((wrapper.emitted('autodetect') as any)[0][0]).toEqual({ sportSettings: [run] })
  })
})

describe('zone editor', () => {
  it('leaves an emptied limit empty', async () => {
    const wrapper = await mountSuspended(ZoneEditor, {
      shallow: true,
      props: { modelValue: [{ name: 'Z1', min: 0, max: 120 }], title: '', units: '', icon: '' }
    })
    ;(wrapper.vm as any).setDraftValue(0, 'max', '')
    await nextTick()
    expect((wrapper.emitted('update:modelValue') as any)[0][0][0].max).toBeNull()
  })
})

it('opens a copied profile with editable zones and target formats even when unset', async () => {
  const { vm } = await mount()
  vm.copySettings(0, {
    name: 'Trail',
    ftp: 230,
    powerZones: null,
    targetPolicy: null,
    targetFormatPolicy: null
  })
  expect(vm.editForm.name).toBe('Run')
  expect(vm.editForm.ftp).toBe(230)
  expect(vm.editForm.targetFormatPolicy.power.mode).toBe('percentFtp')
  expect(vm.editForm.powerZones).toEqual([])
})
