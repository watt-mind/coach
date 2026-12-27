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

const failing = () => Promise.reject(new Error('offline'))
const generated = (request: any) =>
  request.mock.calls.filter(([url]: [string]) => url.includes('/generate'))

it('loads the saved answers again after a failed load instead of replacing them (CW-1508)', async () => {
  const { vm, request, button } = await editor()
  request.mockImplementationOnce(failing as any)
  await vm.fetchToday()
  await nextTick()
  await button(en.daily_checkin_try_again)!.trigger('click')
  await vi.waitFor(() => expect(vm.error).toBe(null))
  expect(generated(request)).toHaveLength(0)
  expect(vm.answers).toEqual({ q: 'YES' })
})

it('generates again after a failed generation', async () => {
  const { vm, request, button } = await editor()
  vm.checkin = { ...today, status: 'FAILED' }
  await nextTick()
  await button(en.daily_checkin_try_again)!.trigger('click')
  expect(generated(request)[0][1].body).toEqual({ force: true })
})

it('keeps the answers of today after a history entry was deleted', async () => {
  const { vm, request, button } = await editor()
  vi.stubGlobal('confirm', () => true)
  vm.loadCheckinIntoEditor({ ...today, id: 'previous', date: '2026-03-28T00:00:00.000Z' })
  await vm.deleteCheckin()
  await nextTick()
  await button(en.daily_checkin_generate)!.trigger('click')
  await vi.waitFor(() => expect(vm.checkin?.id).toBe('current'))
  expect(generated(request)).toHaveLength(0)
})

it('drops a slow load, and its failure, once a newer one has answered', async () => {
  for (const end of ['resolve', 'reject'] as const) {
    const { vm, request } = await editor()
    const slow = Promise.withResolvers<any>()
    request.mockImplementationOnce((() => slow.promise) as any)
    const first = vm.fetchToday()
    await vm.fetchToday()
    vm.userNotes = 'Typed'
    slow[end]({ ...today, userNotes: 'Old' })
    await first
    expect(vm.userNotes).toBe('Typed')
    expect(vm.error).toBe(null)
  }
})

it.each(['submit', 'deleteCheckin'])('leaves another entry open when %s ends', async (action) => {
  const { vm, wrapper, request } = await editor()
  vi.stubGlobal('confirm', () => true)
  const saving = Promise.withResolvers<any>()
  request.mockImplementationOnce((() => saving.promise) as any)
  const ended = vm[action]()
  vm.loadCheckinIntoEditor({ ...today, id: 'previous', date: '2026-03-28T00:00:00.000Z' })
  vm.userNotes = 'Typed'
  saving.resolve({})
  await ended
  expect(wrapper.emitted('update:open')).toBeUndefined()
  expect(vm.checkin.id).toBe('previous')
  expect(vm.userNotes).toBe('Typed')
})

it('closes after saving, unless something was typed meanwhile', async () => {
  const { vm, wrapper, request } = await editor()
  const saving = Promise.withResolvers<any>()
  request.mockImplementationOnce((() => saving.promise) as any)
  const ended = vm.submit()
  vm.userNotes = 'Typed'
  saving.resolve({})
  await ended
  expect(wrapper.emitted('update:open')).toBeUndefined()
  await vm.submit()
  expect(wrapper.emitted('update:open')).toEqual([[false]])
})

it('saves what was typed during a save against the questions that are stored now (CW-1508)', async () => {
  const { vm, request } = await editor()
  const questions = [...today.questions, { id: 'r', text: 'Sore?', answer: 'NO' }]
  vm.loadCheckinIntoEditor({ ...today, questions })
  vm.removeQuestion('r')
  const saving = Promise.withResolvers<any>()
  request.mockImplementationOnce((() => saving.promise) as any)
  const ended = vm.submit()
  vm.userNotes = 'Typed'
  saving.resolve({ ...today, userNotes: null })
  await ended
  request.mockClear()
  await vm.submit()
  expect(request.mock.calls[0]).toEqual([
    '/api/checkin/answer',
    {
      method: 'POST',
      body: {
        checkinId: 'current',
        answers: {},
        questionTexts: { q: 'Rested?' },
        userNotes: 'Typed'
      }
    }
  ])
})

it('waits for new questions after another entry was opened during the request (CW-1508)', async () => {
  const { vm, request } = await editor()
  const asking = Promise.withResolvers<any>()
  request.mockImplementationOnce((() => asking.promise) as any)
  const ended = vm.generate(true)
  vm.loadCheckinIntoEditor({ ...today, id: 'previous', date: '2026-03-28T00:00:00.000Z' })
  asking.resolve({ ...today, status: 'PENDING' })
  await ended
  expect(vm.checkin.id).toBe('previous')
  // The worker has not touched the completed row yet
  await vm.fetchToday()
  expect(vm.checkin).toMatchObject({ id: 'current', status: 'PENDING', questions: [] })
})

it('sends an answer that was changed back during a save', async () => {
  const { vm, request } = await editor()
  vm.answers = { q: 'NO' }
  const saving = Promise.withResolvers<any>()
  request.mockImplementationOnce((() => saving.promise) as any)
  const ended = vm.submit()
  vm.answers = { q: 'YES' }
  saving.resolve({ ...today, questions: [{ id: 'q', text: 'Rested?', answer: 'NO' }] })
  await ended
  request.mockClear()
  await vm.submit()
  expect(request.mock.calls[0]![1]).toMatchObject({ body: { answers: { q: 'YES' } } })
})
