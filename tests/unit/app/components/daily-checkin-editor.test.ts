// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, nextTick, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import DailyCheckinModal from '../../../../app/components/dashboard/DailyCheckinModal.vue'
import en from '../../../../app/i18n/en/dashboard.json'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({
    t: computed(
      () => (key: string, params?: Record<string, string>) =>
        (en[key as keyof typeof en] ?? key).replace('{date}', params?.date ?? '')
    )
  })
}))
mockNuxtImport('useFormat', () => () => ({
  formatDateUTC: (date: string | Date) => new Date(date).toISOString().slice(0, 10),
  timezone: ref('UTC')
}))
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-03-29T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const today = {
  id: 'current',
  date: '2026-03-29',
  status: 'COMPLETED',
  questions: [{ id: 'q', text: 'Rested?', answer: 'YES' }]
}
async function editor() {
  const request = vi.fn(async (url: string, _options?: unknown) =>
    url.includes('/today') ? today : url.includes('quota') ? { quotas: [] } : []
  )
  vi.stubGlobal('$fetch', request)
  const wrapper = await mountSuspended(DailyCheckinModal, {
    shallow: true,
    props: { open: false },
    global: {
      stubs: {
        UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' },
        UCard: { template: '<div><slot /></div>' },
        UButton: { props: ['label'], template: '<button>{{label}}<slot/></button>' },
        UTextarea: { template: '<textarea/>' }
      }
    }
  })
  await wrapper.setProps({ open: true })
  const vm = wrapper.vm as any
  await vi.waitFor(() => expect(vm.checkin?.id).toBe('current'))
  const button = (label: string) => wrapper.findAll('button').find((b) => b.text() === label)
  return { vm, wrapper, request, button }
}
it('identifies the historical day before editing or deleting and returns to today', async () => {
  const { vm, wrapper, button } = await editor()
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  vm.loadCheckinIntoEditor({ ...today, id: 'previous', date: '2026-03-28T00:00:00.000Z' })
  await nextTick()
  expect(wrapper.text()).toContain('2026-03-28')
  expect(wrapper.text()).not.toContain("Today's submission")
  await button('Delete')!.trigger('click')
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('2026-03-28'))
  await button('Back to today')!.trigger('click')
  await vi.waitFor(() => expect(vm.checkin.id).toBe('current'))
})

it('keeps the note and Save after removing the last question', async () => {
  const { vm, wrapper, button, request } = await editor()
  vm.removeQuestion('q')
  vm.userNotes = 'Rest day'
  await nextTick()
  expect(wrapper.find('textarea').exists()).toBe(true)
  await button(en.daily_checkin_save)!.trigger('click')
  expect(request).toHaveBeenCalledWith('/api/checkin/current', {
    method: 'PATCH',
    body: { questions: [], expectedQuestions: today.questions, userNotes: 'Rest day' }
  })
})
