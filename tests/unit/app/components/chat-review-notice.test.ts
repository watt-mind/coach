// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import ChatReviewNotice from '../../../../app/components/chat/ChatReviewNotice.vue'

const { store, language } = vi.hoisted(() => ({
  language: { current: null as any },
  store: { current: { notifications: [] as any[], markAsRead: vi.fn() } }
}))
mockNuxtImport('useNotificationStore', () => () => store.current as any)
vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTolgee: () => ({ value: { getLanguage: () => language.current.value } }),
  useTranslate: () => ({ t: (key: string) => key })
}))

const notice = {
  id: 'n1',
  title: 'Some chats are reviewed',
  message: 'To opt out, write to support@coachwatts.com.',
  link: '/privacy#quality-review'
}
const api = vi.fn()

async function open() {
  const wrapper = await mountSuspended(ChatReviewNotice)
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  language.current = ref('en')
  store.current = reactive({ notifications: [], markAsRead: vi.fn().mockResolvedValue(true) })
  api.mockReset().mockResolvedValue({ notice })
  vi.stubGlobal('$fetch', api)
})

it('shows how to opt out, and counts as read only after OK', async () => {
  const wrapper = await open()
  expect(wrapper.text()).toContain('support@coachwatts.com')
  expect(wrapper.find('a').attributes('href')).toBe('/privacy#quality-review')
  expect(store.current.markAsRead).not.toHaveBeenCalled()

  await wrapper.find('button').trigger('click')
  expect(store.current.markAsRead).toHaveBeenCalledWith('n1')
  expect(wrapper.find('section').exists()).toBe(false)
})

it('comes back when OK could not be saved', async () => {
  store.current.markAsRead.mockResolvedValue(false)
  const wrapper = await open()
  await wrapper.find('button').trigger('click')
  await flushPromises()
  expect(wrapper.find('section').exists()).toBe(true)
})

it('follows the language of the page', async () => {
  const wrapper = await open()
  api.mockResolvedValue({ notice: { ...notice, title: 'Magyarul' } })
  language.current.value = 'hu'
  await flushPromises()
  expect(api).toHaveBeenLastCalledWith('/api/chat/review-notice', { query: { lang: 'hu' } })
  expect(wrapper.text()).toContain('Magyarul')
})

it('goes away when the notice is read in the inbox', async () => {
  const wrapper = await open()
  store.current.notifications = [{ id: 'n1', read: true }]
  await flushPromises()
  expect(wrapper.find('section').exists()).toBe(false)
})

it.each([() => Promise.resolve({ notice: null }), () => Promise.reject(new Error('down'))])(
  'shows nothing without a notice',
  async (answer) => {
    api.mockImplementation(answer)
    expect((await open()).find('section').exists()).toBe(false)
  }
)
