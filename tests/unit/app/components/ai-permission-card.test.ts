// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import AiPermissionCard from '../../../../app/components/dashboard/AiPermissionCard.vue'

const { state } = vi.hoisted(() => ({
  state: { coaching: false, impersonation: null as object | null, maxAge: 0, closed: null as any }
}))
mockNuxtImport('useAuth', () => () => ({ data: ref({ user: { id: 'a' } }) }) as any)
mockNuxtImport('useCoachingStore', () => () => ({ isCoachingMode: state.coaching }) as any)
mockNuxtImport('useCookie', () => (name: string, options: { maxAge: number }) => {
  if (!name.startsWith('cw-closed-')) return ref(state.impersonation) as any
  state.maxAge = options.maxAge
  return state.closed
})
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }) as any)
vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})

const api = vi.fn()
const open = async () => {
  const wrapper = await mountSuspended(AiPermissionCard)
  await flushPromises()
  return wrapper
}
const isShown = async () => (await open()).find('section').exists()

beforeEach(() => {
  localStorage.clear()
  Object.assign(state, { coaching: false, impersonation: null, closed: ref(null) })
  api.mockReset().mockResolvedValue({ granted: true, version: '1' })
  vi.stubGlobal('$fetch', api)
})

it('stores the new version only after Allow', async () => {
  const wrapper = await open()
  expect(api).toHaveBeenCalledTimes(1)
  await wrapper.findAll('button')[0]!.trigger('click')
  await flushPromises()
  expect(api).toHaveBeenLastCalledWith('/api/user/ai-consent', {
    method: 'PUT',
    body: { granted: true, version: '2' }
  })
  expect(wrapper.find('section').exists()).toBe(false)
})

it('stays when the answer could not be saved', async () => {
  const wrapper = await open()
  api.mockRejectedValueOnce(new Error('down'))
  await wrapper.findAll('button')[0]!.trigger('click')
  await flushPromises()
  expect(wrapper.find('section').exists()).toBe(true)
})

it('saves nothing for Not now, and asks this athlete again after 30 days', async () => {
  const wrapper = await open()
  await wrapper.findAll('button')[1]!.trigger('click')
  expect(api).toHaveBeenCalledTimes(1)
  expect(await isShown()).toBe(false)

  const day = 24 * 60 * 60
  expect(state.maxAge).toBe(30 * day)
  state.closed = ref(null)
  localStorage.setItem('ai-permission-later:a', String(Date.now() - 31 * day * 1000))
  expect(await isShown()).toBe(true)
})

it('stays closed for an athlete who closed it before the cookie existed, not for another', async () => {
  localStorage.setItem('ai-permission-later:a', String(Date.now()))
  expect(await isShown()).toBe(false)

  localStorage.clear()
  state.closed = ref('b')
  expect(await isShown()).toBe(true)
})

it.each([
  { granted: null, version: null },
  { granted: false, version: '1' },
  { granted: true, version: '2' }
])('does not ask for %o', async (consent) => {
  api.mockResolvedValue(consent)
  expect(await isShown()).toBe(false)
})

it.each([{ coaching: true }, { impersonation: { adminId: 'admin' } }])(
  'does not ask someone who acts as the athlete',
  async (actor) => {
    Object.assign(state, actor)
    expect(await isShown()).toBe(false)
  }
)
