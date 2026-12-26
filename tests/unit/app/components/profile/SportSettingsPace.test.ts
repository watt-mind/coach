// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SportSettings from '../../../../../app/components/profile/SportSettings.vue'

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
mockNuxtImport('useToast', () => () => ({ add: toast }))

const run = { id: 'run', name: 'Run', types: ['Run'], thresholdPace: 4 }
const trail = { id: 'trail', name: 'Trail', types: ['TrailRun'], thresholdPace: null }

async function edit(settings: any[] = [run, trail], index = 0) {
  const wrapper = await mountSuspended(SportSettings, { shallow: true, props: { settings } })
  const vm = wrapper.vm as any
  vm.startEdit(index, settings[index])
  return { wrapper, vm }
}

const saved = (wrapper: any) => wrapper.emitted('update:settings')?.[0]?.[0]

describe('threshold pace input', () => {
  beforeEach(() => toast.mockReset())

  it('reads a bare number as m/s, with a comma or a point', async () => {
    const { wrapper, vm } = await edit()
    vm.onThresholdPaceInputChange('edit', '4,2')
    vm.saveEdit(0)
    expect(saved(wrapper)[0].thresholdPace).toBe(4.2)
  })

  it.each(['fast', '4:', '250', '0:04'])('does not save "%s"', async (text) => {
    const { wrapper, vm } = await edit()
    vm.onThresholdPaceInputChange('edit', text)
    vm.saveEdit(0)
    expect(saved(wrapper)).toBeUndefined()
    expect(vm.editForm.thresholdPace).toBe(4)
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
  })

  it('clears the threshold when the field is emptied', async () => {
    const { wrapper, vm } = await edit()
    vm.onThresholdPaceInputChange('edit', '')
    vm.saveEdit(0)
    expect(saved(wrapper)[0].thresholdPace).toBeNull()
  })

  it('keeps what changed elsewhere while the form was open (CW-1346)', async () => {
    const { wrapper, vm } = await edit([{ ...run, ftp: 250 }, trail])
    vm.editForm.name = 'Road'
    await wrapper.setProps({ settings: [{ ...run, ftp: 280 }, trail] })
    vm.saveEdit(0)
    expect(saved(wrapper)).toEqual([{ ...run, ftp: 280, name: 'Road' }, trail])
  })

  it('shows the copied threshold', async () => {
    const { vm } = await edit()
    vm.cancelEdit()
    vm.copySettings(1, run)
    expect(vm.editThresholdPaceInput).toBe('4:10')
  })

  it('accepts a running pace in a profile for swimming and running', async () => {
    const { wrapper, vm } = await edit([{ ...run, types: ['Swim', 'Run'] }])
    vm.onThresholdPaceInputChange('edit', '4:00')
    vm.saveEdit(0)
    expect(saved(wrapper)[0].thresholdPace).toBe(4.167)
  })

  it('saves an old implausible threshold that was not touched', async () => {
    const { wrapper, vm } = await edit([{ ...run, thresholdPace: 240 }])
    vm.saveEdit(0)
    expect(saved(wrapper)[0].thresholdPace).toBe(240)
  })

  it('reads zone limits as min:sec only', async () => {
    const { vm } = await edit()
    expect(vm.parsePaceZoneText('4:10', vm.editForm)).toBe(4)
    expect(toast).not.toHaveBeenCalled()
    // Under a /km heading this may be meant as 4:30
    expect(vm.parsePaceZoneText('4.5', vm.editForm)).toBeNull()
    expect(toast).toHaveBeenCalledWith({ title: 'sports_pace_zone_error', color: 'error' })
  })
})

it.each([true, false])(
  'clearing inherited FTP preserves only custom zones (custom %s)',
  async (custom) => {
    const wrapper = await mountSuspended(SportSettings, {
      shallow: true,
      props: { settings: [], profile: { ftp: 250 } as any }
    })
    const vm = wrapper.vm as any
    vm.openAddModal()
    if (custom) vm.addForm.powerZones[0].max = 130
    vm.addForm.ftp = ''
    vm.handleThresholdChange('power', 'add')
    expect(vm.addForm.powerZones).toHaveLength(custom ? 8 : 0)
  }
)

it('opens a focused profile with existing power zones on first render', async () => {
  const wrapper = await mountSuspended(SportSettings, {
    shallow: true,
    props: { settings: [{ ...run, ftp: 250 }], focusSection: 'sport-power' }
  })
  expect((wrapper.vm as any).editForm.ftp).toBe(250)
})

describe('zones while a threshold is edited', () => {
  const custom = [
    { name: 'Easy', min: 0, max: 171 },
    { name: 'Hard', min: 172, max: 400 }
  ]
  const profile = { ...run, ftp: 250, powerZones: custom, lthr: 160, maxHr: 185, hrZones: custom }

  it.each([
    ['power', 'ftp', 'powerZones', 260],
    ['hr', 'maxHr', 'hrZones', 190]
  ])('keeps custom %s zones when %s returns to its value', async (type, key, zones, value) => {
    const { wrapper, vm } = await edit([profile])
    vm.editForm[key] = value
    vm.handleThresholdChange(type, 'edit')
    expect(vm.editForm[zones]).not.toEqual(custom)
    vm.editForm[key] = (profile as any)[key]
    vm.handleThresholdChange(type, 'edit')
    vm.saveEdit(0)
    expect(saved(wrapper)[0][zones]).toEqual(custom)
  })
})
