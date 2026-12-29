// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, nextTick } from 'vue'
import { format, fromZonedTime, toZonedTime } from 'date-fns-tz'
import { afterEach, expect, it, vi } from 'vitest'
import MeasurementsSettings from '../../../../../app/components/profile/MeasurementsSettings.vue'

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
mockNuxtImport('useToast', () => () => ({ add: toast }))
// The athlete lives in Auckland, whatever timezone this machine has
mockNuxtImport('useFormat', () => () => ({
  formatDateUTC: (date: string) => date.slice(0, 10),
  formatUserDate: (date: Date | string, tz: string, pattern: string) =>
    format(toZonedTime(new Date(date), tz), pattern),
  getUserDateFromLocal: (day: string, time: string) =>
    fromZonedTime(`${day}T${time}`, 'Pacific/Auckland'),
  timezone: computed(() => 'Pacific/Auckland')
}))
mockNuxtImport('useUserStore', () => () => ({ profile: { heightUnits: 'ft/in' }, user: {} }))

afterEach(() => {
  vi.unstubAllGlobals()
  toast.mockReset()
})

it.each([
  [null, null, null],
  [0, 0, null],
  [5, null, 152],
  [5, 10, 178]
])('validates imperial height %s ft %s in', async (feet, inches, expected) => {
  const fetch = vi.fn().mockResolvedValue({ items: [] })
  Object.assign(fetch, { raw: vi.fn().mockResolvedValue({ _data: null }) })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  vm.selectedMetric = 'height'
  vm.heightFt = feet
  vm.heightIn = inches
  await vm.saveMeasurement()
  const post = fetch.mock.calls.find((call: any[]) => call[1]?.method === 'POST')
  if (expected === null) {
    expect(post).toBeUndefined()
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
  } else {
    expect(post?.[1].body.value).toBeCloseTo(expected)
  }
  wrapper.unmount()
})

it.each([
  ['only the notes', 70.2, undefined],
  ['the value', 71, 71]
])('sends what was edited when changing %s', async (_, shown, expected) => {
  const fetch = vi.fn().mockResolvedValue({ items: [] })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  vm.openEditModal({ id: 'm1', metricKey: 'weight', unit: 'kg', value: 70.24, notes: '' })
  vm.editValue = shown
  vm.editNotes = 'after breakfast'
  await vm.saveEdit()

  const patch = fetch.mock.calls.find((call: any[]) => call[1]?.method === 'PATCH')?.[1].body
  expect(patch.value).toBe(expected)
  expect(patch.notes).toBe('after breakfast')
  wrapper.unmount()
})

it("enters and shows measurement times in the athlete's timezone", async () => {
  const fetch = vi.fn().mockResolvedValue({ items: [] })
  Object.assign(fetch, { raw: vi.fn().mockResolvedValue({ _data: null }) })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  vm.selectedMetric = 'weight'
  vm.value = 70
  vm.recordedAt = '2026-12-25T07:00'
  await vm.saveMeasurement()

  const post = fetch.mock.calls.find((call: any[]) => call[1]?.method === 'POST')
  expect(wrapper.emitted('changed')).toHaveLength(1)
  expect(post?.[1].body.recordedAt).toBe('2026-12-24T18:00:00.000Z')
  expect(vm.formatRecordedAt({ recordedAt: '2026-12-24T18:00:00.000Z' })).toBe('2026-12-25 07:00')
  // A wellness entry is a calendar day and does not move
  expect(
    vm.formatRecordedAt({ recordedAt: '2026-12-25T00:00:00.000Z', sourceRefType: 'wellness' })
  ).toBe('2026-12-25')
  wrapper.unmount()
})

it('gives custom names in other scripts their own keys and keeps older ones', async () => {
  const fetch = vi.fn().mockResolvedValue({
    items: [],
    latestByMetric: {
      'custom:h_fte': {
        metricKey: 'custom:h_fte',
        displayName: 'Hüfte',
        recordedAt: '2026-12-01T00:00:00.000Z'
      }
    }
  })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  vm.selectedMetric = 'custom'
  const keyFor = (name: string) => {
    vm.customName = name
    return vm.buildMetricKey()
  }

  expect(keyFor('腰围')).toBe('custom:腰围')
  expect(keyFor('臂围')).toBe('custom:臂围')
  expect(keyFor('Neck size')).toBe('custom:neck_size')
  await vi.waitFor(() => expect(keyFor('hüfte')).toBe('custom:h_fte'))
  wrapper.unmount()
})

it('gives two names that lead to the same key separate histories', async () => {
  const entry = (metricKey: string, displayName: string | null) => ({ metricKey, displayName })
  const fetch = vi.fn().mockResolvedValue({
    items: [],
    latestByMetric: {
      'custom:arm_l': entry('custom:arm_l', 'Arm-L'),
      'custom:calf_r': entry('custom:calf_r', 'Calf R'),
      'custom:calf_r_2': entry('custom:calf_r_2', 'Calf-R'),
      'custom:neck': entry('custom:neck', null)
    }
  })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  vm.selectedMetric = 'custom'
  const keyFor = (name: string) => {
    vm.customName = name
    return vm.buildMetricKey()
  }

  await vi.waitFor(() => expect(keyFor('Arm L')).toBe('custom:arm_l_2'))
  expect(keyFor(' arm-l')).toBe('custom:arm_l')
  expect(keyFor('Calf-R')).toBe('custom:calf_r_2')
  expect(keyFor('Calf/R')).toBe('custom:calf_r_3')
  expect(keyFor('Neck')).toBe('custom:neck')
  wrapper.unmount()
})

it('keeps emoji names apart', async () => {
  const fetch = vi.fn().mockResolvedValue({
    items: [],
    latestByMetric: {
      'custom:arm': { metricKey: 'custom:arm', displayName: 'Arm 💪' },
      custom: { metricKey: 'custom', displayName: '💪' }
    }
  })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  vm.selectedMetric = 'custom'
  const keyFor = (name: string) => {
    vm.customName = name
    return vm.buildMetricKey()
  }

  await vi.waitFor(() => expect(keyFor('Arm 📏')).toBe('custom:arm_2'))
  expect(keyFor('📏')).toBe('custom_2')
  wrapper.unmount()
})

it('saves a custom measurement of zero', async () => {
  const fetch = vi.fn().mockResolvedValue({ items: [] })
  Object.assign(fetch, { raw: vi.fn().mockResolvedValue({ _data: null }) })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  vm.selectedMetric = 'custom'
  vm.customName = 'Soreness'
  vm.value = '0'
  await vm.saveMeasurement()

  const post = fetch.mock.calls.find((call: any[]) => call[1]?.method === 'POST')
  expect(post?.[1].body.value).toBe(0)
  wrapper.unmount()
})

it('reads the names in use before it saves a custom one after a failed load', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({
      items: [],
      latestByMetric: { 'custom:arm_l': { metricKey: 'custom:arm_l', displayName: 'Arm-L' } }
    })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  await vi.waitFor(() => expect(vm.loadFailed).toBe(true))
  vm.selectedMetric = 'custom'
  vm.customName = 'Arm L'
  vm.value = 30
  await vm.saveMeasurement()

  const post = fetch.mock.calls.find((call: any[]) => call[1]?.method === 'POST')
  expect(post?.[1].body.metricKey).toBe('custom:arm_l_2')
  wrapper.unmount()
})

it('sends an entry again with its id and locks the form while saving', async () => {
  let fail: (error: Error) => void = () => {}
  const fetch = vi.fn((_url: string, options?: any) =>
    options?.method === 'POST'
      ? new Promise((_, reject) => (fail = reject))
      : Promise.resolve({ items: [] })
  )
  Object.assign(fetch, { raw: vi.fn().mockResolvedValue({ _data: null }) })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings)
  const vm = wrapper.vm as any
  const attempt = async (value: number, recordedAt: string) => {
    vm.selectedMetric = 'weight'
    vm.value = value
    vm.recordedAt = recordedAt
    const saving = vm.saveMeasurement()
    await nextTick()
    expect(wrapper.find('fieldset').attributes('disabled')).toBeDefined()
    fail(new Error('No answer'))
    await saving
    await nextTick()
    expect(wrapper.find('fieldset').attributes('disabled')).toBeUndefined()
  }

  await attempt(68, '2026-12-25T07:00')
  await attempt(68, '2026-12-25T07:00')
  await attempt(68.5, '2026-12-26T07:00')

  const [first, again, other] = fetch.mock.calls
    .filter((call) => call[1]?.method === 'POST')
    .map((call) => call[1].body.entryId)
  expect(first).toMatch(/^[\w-]{36}$/)
  expect(again).toBe(first)
  expect(other).not.toBe(first)
  wrapper.unmount()
})

it('tells the page after a saved measurement, so that the weight in effect is read again', async () => {
  const fetch = vi.fn().mockResolvedValue({ items: [] })
  Object.assign(fetch, { raw: vi.fn().mockResolvedValue({ _data: null }) })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  vm.selectedMetric = 'weight'
  vm.value = 80
  await vm.saveMeasurement()

  expect(wrapper.emitted('changed')).toHaveLength(1)
  wrapper.unmount()
})

it('starts a new history page when filtering for an older measurement', async () => {
  const height = { metricKey: 'height', source: 'manual_edit', value: 180, unit: 'cm' }
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({
      items: [],
      latestByMetric: { height },
      pageInfo: { hasMore: true, nextCursor: { id: 'old', recordedAt: '2026-01-01' } }
    })
    .mockResolvedValue({ items: [height] })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  await vi.waitFor(() => expect(vm.hasMoreEntries).toBe(true))
  vm.historyMetricFilter = 'height'
  vm.historySourceFilter = 'manual'
  await vi.waitFor(() => expect(vm.filteredEntries).toEqual([height]))
  expect(fetch.mock.calls.at(-1)?.[1].query).toEqual({
    limit: 250,
    historyMetricKey: 'height',
    historySource: 'manual'
  })
  wrapper.unmount()
})

it('does not let Load more replace a refresh after editing a measurement', async () => {
  const fresh = Promise.withResolvers<any>()
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({
      items: [],
      pageInfo: { hasMore: true, nextCursor: { id: 'old', recordedAt: '2026-03-01' } }
    })
    .mockReturnValueOnce(fresh.promise)
    .mockResolvedValue({ items: [] })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  const refresh = vm.refreshMeasurements()
  await vm.loadMoreMeasurements()
  fresh.resolve({ items: [{ id: 'fresh', metricKey: 'weight', source: 'manual' }] })
  await refresh
  expect(vm.entries[0]?.id).toBe('fresh')
  expect(fetch).toHaveBeenCalledTimes(2)
  wrapper.unmount()
})
it('keeps loading until the latest filter request settles', async () => {
  const older = Promise.withResolvers<any>(),
    newer = Promise.withResolvers<any>()
  vi.stubGlobal(
    '$fetch',
    vi
      .fn()
      .mockResolvedValueOnce({ items: [] })
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise)
  )
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  const first = vm.loadHistory(),
    second = vm.loadHistory()
  older.resolve({ items: [] })
  await first
  expect(vm.loading).toBe(true)
  newer.resolve({ items: [] })
  await second
  expect(vm.loading).toBe(false)
  wrapper.unmount()
})

async function mountWith(handler: (url: string, options?: any) => Promise<unknown>) {
  const fetch = vi.fn(handler)
  Object.assign(fetch, { raw: vi.fn().mockResolvedValue({ _data: null }) })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings)
  await flushPromises()
  return { fetch, wrapper, vm: wrapper.vm as any }
}

const toastTitles = () => toast.mock.calls.map(([options]) => options.title)

it('reports a saved entry as saved when only the history reload fails, and offers it again', async () => {
  let offline = false
  const { wrapper, vm } = await mountWith(async (_url, options) => {
    if (options?.method === 'POST') offline = true
    else if (offline) throw new Error('offline')
    return { items: [] }
  })
  vm.selectedMetric = 'weight'
  vm.value = 70
  await vm.saveMeasurement()
  await flushPromises()

  expect(toastTitles()).toContain('measurements_toast_added_title')
  expect(toastTitles()).not.toContain('measurements_toast_save_failed_title')
  offline = false
  await wrapper.get('[data-testid="measurements-retry"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-testid="measurements-retry"]').exists()).toBe(false)
  wrapper.unmount()
})

it('refuses a time the clocks skip', async () => {
  const { fetch, wrapper, vm } = await mountWith(async () => ({ items: [] }))
  vm.selectedMetric = 'weight'
  vm.value = 70
  vm.recordedAt = '2026-09-27T02:30'
  await vm.saveMeasurement()

  expect(fetch.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false)
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({ description: 'measurements_toast_skipped_time_desc' })
  )
  wrapper.unmount()
})

it('leaves another entry open when an earlier save finishes', async () => {
  const pending = Promise.withResolvers<unknown>()
  const { wrapper, vm } = await mountWith((_url, options) =>
    options?.method === 'PATCH' ? pending.promise : Promise.resolve({ items: [] })
  )
  const entry = (id: string, metricKey: string) => ({
    id,
    metricKey,
    unit: 'cm',
    value: 80,
    recordedAt: '2026-12-01T00:00:00.000Z'
  })
  vm.openEditModal(entry('a', 'weight'))
  const saving = vm.saveEdit()
  vm.showEditModal = false
  vm.openEditModal(entry('b', 'waist'))
  pending.resolve({})
  await saving

  expect(vm.showEditModal).toBe(true)
  expect(wrapper.emitted('changed')).toHaveLength(1)
  wrapper.unmount()
})

it('keeps the filters when nothing matches them', async () => {
  const { wrapper, vm } = await mountWith(async () => ({ items: [] }))
  expect(wrapper.text()).toContain('measurements_empty_history')
  vm.historySourceFilter = 'oauth'
  await flushPromises()

  expect(wrapper.text()).toContain('measurements_empty_filtered')
  expect(wrapper.text()).toContain('measurements_form_source')
  expect(wrapper.text()).not.toContain('measurements_empty_history')
  wrapper.unmount()
})

it('saves the prefilled moment in the second of two repeated hours', async () => {
  // Auckland shows 02:30 at 13:30Z and again at 14:30Z
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-04-04T14:30:20Z') })
  try {
    const { fetch, wrapper, vm } = await mountWith(async () => ({ items: [] }))
    expect(vm.recordedAt).toBe('2026-04-05T02:30')
    vm.selectedMetric = 'weight'
    vm.value = 70
    await vm.saveMeasurement()
    const post = fetch.mock.calls.find(([, options]) => options?.method === 'POST')
    expect(post![1].body.recordedAt).toBe('2026-04-04T14:30:00.000Z')
    wrapper.unmount()
  } finally {
    vi.useRealTimers()
  }
})

it('does not blame the clocks for a time that was left out', async () => {
  const { wrapper, vm } = await mountWith(async () => ({ items: [] }))
  vm.selectedMetric = 'weight'
  vm.value = 70
  vm.recordedAt = ''
  await vm.saveMeasurement()
  expect(toast.mock.calls.at(-1)![0].description).toBe('measurements_toast_save_failed_desc')
  wrapper.unmount()
})

it('frees the form after a save without waiting for the history', async () => {
  let isSaved = false
  const { wrapper, vm } = await mountWith((_url, options) => {
    if (options?.method === 'POST') isSaved = true
    else if (isSaved) return new Promise(() => {})
    return Promise.resolve({ items: [] })
  })
  vm.selectedMetric = 'weight'
  vm.value = 70
  void vm.saveMeasurement()
  await flushPromises()
  expect(vm.saving).toBe(false)
  wrapper.unmount()
})

it('keeps decimal inches and refuses a cleared measurement', async () => {
  const fetch = vi.fn().mockResolvedValue({ items: [] })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(MeasurementsSettings, { shallow: true })
  const vm = wrapper.vm as any
  vm.openEditModal({ id: 'm1', metricKey: 'waist', unit: 'cm', value: 81.28 })
  vm.editValue = ''
  await vm.saveEdit()
  expect(fetch.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false)
  vm.editValue = '32,5'
  await vm.saveEdit()
  expect(fetch.mock.calls.find(([, options]) => options?.method === 'PATCH')?.[1].body.value).toBe(
    82.55
  )
  wrapper.unmount()
})

it('keeps the prefilled moment where the browser repeats the hour too', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-04-04T14:30:20Z') })
  // The threads of the test run can't change the zone of the browser. In the second of two
  // repeated hours, setting local seconds lands in the first one.
  const local = vi.spyOn(Date.prototype, 'setSeconds').mockImplementation(function (this: Date) {
    return this.setTime(this.getTime() - 60 * 60 * 1000)
  })
  try {
    const { wrapper, vm, fetch } = await mountWith(async () => ({ items: [] }))
    vm.selectedMetric = 'weight'
    vm.value = 70
    await vm.saveMeasurement()
    const post = fetch.mock.calls.find(([, options]) => options?.method === 'POST')
    expect(post![1].body.recordedAt).toBe('2026-04-04T14:30:00.000Z')
    wrapper.unmount()
  } finally {
    local.mockRestore()
    vi.useRealTimers()
  }
})
