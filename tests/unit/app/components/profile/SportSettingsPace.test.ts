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

  it('starts with pace per mile for an athlete who uses miles', async () => {
    const wrapper = await mountSuspended(SportSettings, {
      shallow: true,
      props: { settings: [run], profile: { distanceUnits: 'Miles' } }
    })
    const vm = wrapper.vm as any
    vm.startEdit(0, run)
    expect(vm.editThresholdPaceInput).toBe('6:42')
  })
})

it('names the load order and the target formats instead of their codes', async () => {
  const { vm } = await edit()
  expect(vm.formatLoadPreference('HR_PACE_POWER')).toBe(
    'sports_metric_heart_rate, sports_metric_pace, sports_metric_power'
  )
  expect(vm.loadPreferenceItems.map((item: any) => item.value)).toContain('HR_PACE_POWER')
  expect(vm.hrFormatItems[0]).toEqual({ value: 'percentLthr', label: '% LTHR' })
  expect(vm.targetMetricItems[0]).toEqual({
    value: 'heartRate',
    label: 'sports_metric_heart_rate'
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

it('names a threshold heart rate above the maximum before it is sent', async () => {
  const { wrapper, vm } = await edit([{ ...run, lthr: 170, maxHr: 190 }])
  vm.editForm.lthr = 195
  vm.saveEdit(0)
  expect(saved(wrapper)).toBeUndefined()
  expect(vm.editErrors).toEqual({ lthr: 'lthr_above_max_hr' })
  expect(vm.editForm.lthr).toBe(195)

  vm.editForm.maxHr = 200
  vm.saveEdit(0)
  expect(saved(wrapper)[0]).toMatchObject({ lthr: 195, maxHr: 200 })
})

it('leaves zones that the server brings back to the server', async () => {
  const cleared = { powerZones: { ftp: 250, powerZones: [{ name: 'Mine', min: 0, max: 200 }] } }
  const { wrapper, vm } = await edit([{ ...run, zoneConfiguration: { clearedZones: cleared } }])
  vm.editForm.ftp = 260
  vm.handleThresholdChange('power', 'edit')
  expect(vm.editForm.powerZones).toEqual([])
  vm.editForm.lthr = 170
  vm.handleThresholdChange('hr', 'edit')
  expect(vm.editForm.hrZones.length).toBeGreaterThan(0)

  // The button builds new ones, which then follow the threshold
  vm.recalculateZones('power', 'edit')
  const built = JSON.stringify(vm.editForm.powerZones)
  vm.editForm.ftp = 280
  vm.handleThresholdChange('power', 'edit')
  expect(vm.editForm.powerZones.length).toBeGreaterThan(0)
  expect(JSON.stringify(vm.editForm.powerZones)).not.toBe(built)
  vm.saveEdit(0)
  expect(saved(wrapper)[0].powerZones.length).toBeGreaterThan(0)
})

describe('pace zones calculated from a pace that is then corrected', () => {
  const bounds = (vm: any) => vm.editForm.paceZones.map((zone: any) => [zone.min, zone.max])

  it('follow the correction', async () => {
    const { vm } = await edit()
    vm.onThresholdPaceInputChange('edit', '5:00')
    vm.recalculateZones('pace', 'edit')
    vm.onThresholdPaceInputChange('edit', '')
    vm.onThresholdPaceInputChange('edit', '4:00')

    expect(vm.editForm.paceZones[0].max).toBe(3.25)
  })

  it('stay once the athlete has changed them', async () => {
    const { vm } = await edit()
    vm.recalculateZones('pace', 'edit')
    vm.editForm.paceZones[0].max = 3.3
    const before = bounds(vm)
    vm.onThresholdPaceInputChange('edit', '4:00')

    expect(bounds(vm)).toEqual(before)
  })
})

describe('clearing thresholds after recalculating zones', () => {
  it('discards the intermediate heart rate zones when both inputs are cleared', async () => {
    const { wrapper, vm } = await edit([{ ...run, lthr: 165, maxHr: 185, hrZones: [] }])
    vm.editForm.lthr = ''
    vm.handleThresholdChange('hr', 'edit')
    expect(vm.editForm.hrZones.length).toBeGreaterThan(0)
    vm.editForm.maxHr = ''
    vm.handleThresholdChange('hr', 'edit')
    vm.saveEdit(0)
    expect(saved(wrapper)[0]).toMatchObject({ lthr: null, maxHr: null, hrZones: [] })
  })

  it('does not save generated pace zones after the pace is removed', async () => {
    const { wrapper, vm } = await edit([{ ...run, paceZones: [] }])
    vm.recalculateZones('pace', 'edit')
    vm.onThresholdPaceInputChange('edit', '')
    vm.saveEdit(0)
    expect(saved(wrapper)[0]).toMatchObject({ thresholdPace: null, paceZones: [] })
  })

  it('keeps custom limits when clearing the inputs of a new sport', async () => {
    const { wrapper, vm } = await edit()
    vm.openAddModal()
    vm.addForm.types = ['Ride']
    vm.addForm.lthr = 165
    vm.handleThresholdChange('hr', 'add')
    vm.addForm.hrZones[0].max = 111
    vm.addForm.lthr = ''
    vm.handleThresholdChange('hr', 'add')
    vm.onThresholdPaceInputChange('add', '4:00')
    vm.recalculateZones('pace', 'add')
    vm.onThresholdPaceInputChange('add', '')
    vm.addSport()
    const added = saved(wrapper).at(-1)
    expect(added.hrZones[0].max).toBe(111)
    expect(added.paceZones).toEqual([])
  })
})
