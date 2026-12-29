// @vitest-environment happy-dom
import { createFetch } from 'ofetch'
import { mount, flushPromises } from '@vue/test-utils'
import { ref, computed, watch, nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Modal from '../../../../../app/components/activities/DeduplicateModal.vue'

vi.mock('@tolgee/vue', async () => {
  const en: Record<string, string> = (await import('../../../../../app/i18n/en/activities.json'))
    .default
  // Templates call t(key); the script calls t.value(key).
  const translate = (key: string, params: Record<string, unknown> = {}) =>
    (en[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params[name]))
  return {
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

vi.mock('@nuxt/ui/runtime/composables/useToast.js', () => ({ useToast: () => ({ add: vi.fn() }) }))

const mocks = vi.hoisted(() => ({ runs: null as any }))
vi.mock('../../../../../app/composables/useFormat', () => ({
  useFormat: () => ({ formatDateUTC: () => 'Jan 1', timezone: ref('Pacific/Auckland') })
}))
vi.mock('../../../../../app/composables/useUserRuns', () => ({
  useUserRuns: () => ({ runs: mocks.runs }),
  trackStartedRun: vi.fn()
}))
let wrapper: ReturnType<typeof mount>
let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  mocks.runs = ref([])
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useFormat', () => ({
    formatDateUTC: () => 'Jan 1',
    timezone: ref('Pacific/Auckland')
  }))
  fetchMock = vi
    .fn()
    .mockResolvedValueOnce({ success: true, taskId: 'scan' })
    .mockResolvedValueOnce({ success: true, taskId: 'merge' })
    .mockResolvedValueOnce({ success: true, taskId: 'fresh' })
  vi.stubGlobal('$fetch', fetchMock)
  wrapper = mount(Modal, {
    props: { open: true },
    global: {
      stubs: {
        UModal: { template: '<div><slot name="body"/><slot name="footer"/></div>' },
        UButton: { props: ['disabled'], template: '<button :disabled="disabled"><slot/></button>' },
        UIcon: true,
        UCheckbox: true,
        UBadge: true,
        UTooltip: { template: '<span><slot/></span>' }
      }
    }
  })
})
afterEach(() => {
  wrapper?.unmount()
  vi.unstubAllGlobals()
})
async function click(label: string) {
  const button = wrapper.findAll('button').find((b) => b.text().includes(label))
  expect(button, label).toBeDefined()
  await button!.trigger('click')
  await flushPromises()
}
async function complete(id: string, output: any) {
  mocks.runs.value = [{ id, status: 'COMPLETED', output }]
  await nextTick()
}
const group = (id: string) => ({
  bestWorkoutId: id,
  workouts: [{ id, title: id, date: '2026-01-01', durationSec: 60 }],
  toDelete: []
})
async function merge() {
  await click('Scan for duplicates')
  expect(wrapper.text()).toContain('Scanning for duplicates...')
  await complete('scan', { duplicateGroups: [group('old')] })
  await click('Merge 1 groups')
  expect(wrapper.text()).toContain('Merging activities...')
}
it.each([undefined, 0])('preserves success for legacy/zero skips (%s)', async (groupsSkipped) => {
  await merge()
  await complete('merge', { workoutsKept: 2, workoutsDeleted: 3, groupsSkipped })
  expect(wrapper.text()).toContain('Deduplication complete')
  expect(wrapper.text()).toContain('Successfully merged 2 activities and marked 3 as duplicates.')
  expect(wrapper.text()).not.toContain('Scan again')
  expect(wrapper.emitted('updated')).toHaveLength(1)
})
it.each([
  [1, 2, 3],
  [2, 0, 0]
])('qualifies %s skips and scans fresh', async (groupsSkipped, workoutsKept, workoutsDeleted) => {
  await merge()
  await complete('merge', { groupsSkipped, workoutsKept, workoutsDeleted })
  expect(wrapper.text()).toContain('Completed with skipped groups')
  expect(wrapper.text()).toContain(
    `${groupsSkipped} duplicate groups were skipped because records changed`
  )
  expect(wrapper.text()).toContain(
    `merged ${workoutsKept} activities and marked ${workoutsDeleted}`
  )
  expect(wrapper.emitted('updated')).toHaveLength(1)
  await click('Scan again')
  expect(fetchMock).toHaveBeenLastCalledWith('/api/workouts/deduplicate', {
    method: 'POST',
    timeout: 60_000,
    body: { dryRun: true }
  })
  expect(wrapper.text()).not.toContain('old')
  await complete('merge', { workoutsKept: 99 })
  expect(wrapper.text()).toContain('Scanning for duplicates...')
  await complete('fresh', { duplicateGroups: [group('new'), group('new2')] })
  expect(wrapper.text()).toContain('Merge 2 groups')
})

it("dates a group by the athlete's day, not the UTC one", async () => {
  await click('Scan for duplicates')
  const late = group('late')
  late.workouts[0]!.date = '2026-01-01T20:00:00Z'
  await complete('scan', { duplicateGroups: [late] })

  expect(wrapper.text()).toContain('Jan 2, 2026')
})

it('confirms the members of each group that were on the screen (CW-1441)', async () => {
  await click('Scan for duplicates')
  const reviewed = group('kept')
  reviewed.workouts.push({ ...reviewed.workouts[0]!, id: 'copy' })
  await complete('scan', { duplicateGroups: [reviewed] })
  await click('Merge 1 groups')

  expect(fetchMock).toHaveBeenLastCalledWith('/api/workouts/deduplicate', {
    method: 'POST',
    timeout: 60_000,
    body: {
      dryRun: false,
      targetBestWorkoutIds: ['kept'],
      reviewedGroups: [{ bestWorkoutId: 'kept', workoutIds: ['kept', 'copy'] }]
    }
  })
})

it('leaves uncertain manual matches unchecked when confirming the scan', async () => {
  await click('Scan for duplicates')
  await complete('scan', {
    duplicateGroups: [{ ...group('manual'), uncertain: true }, group('recorded')]
  })
  expect(wrapper.text()).toContain('Check before merging')
  await click('Merge 1 groups')
  expect(fetchMock.mock.lastCall![1].body.targetBestWorkoutIds).toEqual(['recorded'])
})

it('shows a scan that ended before the request that started it answered', async () => {
  let answer!: (value: unknown) => void
  fetchMock.mockReset()
  fetchMock.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  await click('Scan for duplicates')
  await complete('scan', { duplicateGroups: [group('quick')] })

  answer({ success: true, taskId: 'scan' })
  await flushPromises()

  expect(wrapper.text()).toContain('Merge 1 groups')
})

it('keeps the reviewed groups and selection when the merge request fails', async () => {
  fetchMock
    .mockReset()
    .mockResolvedValueOnce({ success: true, taskId: 'scan' })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ success: true, taskId: 'retry' })
  await click('Scan for duplicates')
  await complete('scan', { duplicateGroups: [group('ride'), group('run')] })
  const vm = wrapper.vm as any
  vm.toggleSelection('ride')
  await nextTick()
  await click('Merge 1 groups')
  expect(wrapper.text()).toContain('ride')
  expect(wrapper.text()).toContain('run')
  await click('Merge 1 groups')
  expect(fetchMock.mock.lastCall![1].body.targetBestWorkoutIds).toEqual(['run'])
})

it('names only the skipped groups with their numbers from the review', async () => {
  await click('Scan for duplicates')
  await complete('scan', { duplicateGroups: [group('Race'), group('Sunday ride')] })
  await click('Merge 2 groups')
  await complete('merge', {
    groupsSkipped: 1,
    workoutsKept: 1,
    workoutsDeleted: 1,
    skippedBestWorkoutIds: ['Sunday ride']
  })
  expect(wrapper.text()).toContain('Group 2')
  expect(wrapper.text()).toContain('Sunday ride')
  expect(wrapper.text()).not.toContain('Race')
})

it.each(['scan', 'merge'])('releases the dialog if the %s request never answers', async (step) => {
  if (step === 'merge') {
    await click('Scan for duplicates')
    await complete('scan', { duplicateGroups: [group('ride')] })
  }
  vi.useFakeTimers()
  try {
    vi.stubGlobal(
      '$fetch',
      createFetch({
        fetch: (_url, init) =>
          new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
          })
      })
    )
    const vm = wrapper.vm as any
    if (step === 'merge') void vm.confirmDeduplication()
    else void vm.startScan()
    expect(vm.submitting).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(vm.submitting).toBe(false)
    expect(vm.state).toBe(step === 'merge' ? 'review' : 'idle')
    if (step === 'merge') expect(vm.selectedGroups.has('ride')).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})
