// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { rememberPendingJoin, takePendingJoin } from '../../../../app/utils/pending-join'
import JoinPage from '../../../../app/pages/join/[code].vue'

// CW-947: a rejected automatic accept (`?accept=1`) used to restart itself forever.
const { navigateToMock, pushMock, toastAddMock, state } = vi.hoisted(() => ({
  navigateToMock: vi.fn(),
  pushMock: vi.fn(),
  toastAddMock: vi.fn(),
  state: { session: null as any }
}))

mockNuxtImport('navigateTo', () => navigateToMock)
mockNuxtImport('useAuth', () => () => ({ data: state.session }))
mockNuxtImport('useRoute', () => () => ({ params: { code: 'abc123' }, query: { accept: '1' } }))
mockNuxtImport('useToast', () => () => ({ add: toastAddMock }))

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTolgee: () => ref({ getLanguage: () => 'en' }),
  useTranslate: () => ({ t: ref((_key: string, fallback: string) => fallback) })
}))

const UButtonStub = defineComponent({
  name: 'UButton',
  props: { label: { type: String, default: '' } },
  emits: ['click'],
  template: '<button type="button" @click="$emit(\'click\')"><slot />{{ label }}</button>'
})

const signedIn = () => ({ user: { id: 'athlete-1', email: 'other@example.test' } })
const invite = { type: 'ATHLETE_INVITE', name: 'Test Coach', coachJoin: null }

let getInvite: () => Promise<unknown>
let postInvite: ReturnType<typeof vi.fn>

async function settle() {
  for (let i = 0; i < 10; i++) {
    await flushPromises()
    await nextTick()
  }
}

async function mountPage() {
  const wrapper = await mountSuspended(JoinPage, {
    shallow: true,
    global: {
      renderStubDefaultSlot: true,
      stubs: { UButton: UButtonStub, UCard: { template: '<div><slot /></div>' } }
    }
  })
  // Spy after mounting, on the router instance the page holds.
  vi.spyOn(wrapper.vm.$router, 'push').mockImplementation(pushMock)
  await settle()
  return wrapper
}

describe('join invite auto-accept (CW-947)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rememberPendingJoin('abc123')
    state.session = ref(signedIn())
    getInvite = () => Promise.resolve(invite)
    // Stop answering after a few rejections, so a retry loop fails the test instead of hanging it.
    const rejection = { data: { message: 'This invite is restricted to another email address' } }
    let attempts = 0
    postInvite = vi.fn(() => (++attempts > 5 ? new Promise(() => {}) : Promise.reject(rejection)))
    vi.stubGlobal(
      '$fetch',
      vi.fn((_url: string, options?: { method?: string }) =>
        options?.method === 'POST' ? (postInvite as any)() : (getInvite as any)()
      )
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('tries once when the server rejects, even if the session refreshes', async () => {
    const wrapper = await mountPage()

    expect(postInvite).toHaveBeenCalledTimes(1)
    expect(toastAddMock).toHaveBeenCalledTimes(1)

    state.session.value = signedIn()
    await settle()

    expect(postInvite).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('waits for the button when the visitor only opened the link', async () => {
    takePendingJoin('abc123')
    const wrapper = await mountPage()
    expect(postInvite).not.toHaveBeenCalled()

    // Neither does a request from long ago, or one for another code.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 60 * 60 * 1000 })
    rememberPendingJoin('abc123')
    vi.useRealTimers()
    expect(takePendingJoin('abc123')).toBe(false)
    rememberPendingJoin('other')
    const second = await mountPage()
    expect(postInvite).not.toHaveBeenCalled()
    wrapper.unmount()
    second.unmount()
  })

  it('still allows a manual retry that succeeds and navigates', async () => {
    const wrapper = await mountPage()
    postInvite.mockResolvedValue({ success: true, type: 'ATHLETE_INVITE' })

    const accept = wrapper.findAll('button').find((b) => b.text() === 'Accept invitation')
    await accept!.trigger('click')
    await settle()

    expect(postInvite).toHaveBeenCalledTimes(2)
    expect(pushMock).toHaveBeenCalledWith('/coaching/team')
    wrapper.unmount()
  })

  it('does not submit while signed out', async () => {
    state.session = ref(null)
    const wrapper = await mountPage()

    expect(postInvite).not.toHaveBeenCalled()
    expect(navigateToMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('does not submit while the invite is loading', async () => {
    // The page waits for the invite in setup, so the mount itself stays pending.
    const requested = vi.fn(() => new Promise(() => {}))
    getInvite = requested
    void mountPage()
    await settle()
    await vi.waitFor(() => expect(requested).toHaveBeenCalled())
    await settle()

    expect(postInvite).not.toHaveBeenCalled()
  })
})

describe('join invite error state (CW-561)', () => {
  const links = async (session: object | null) => {
    state.session = ref(session)
    vi.stubGlobal(
      '$fetch',
      vi.fn(() => Promise.reject({ data: { message: 'Invalid or expired invitation code' } }))
    )
    const wrapper = await mountPage()
    const targets = wrapper.findAllComponents(UButtonStub).map((b) => b.vm.$attrs.to)
    wrapper.unmount()
    vi.unstubAllGlobals()
    return targets
  }

  it('sends a signed-out visitor to the homepage or login, not the dashboard', async () => {
    expect(await links(null)).toEqual(['/', '/login'])
  })

  it('keeps the dashboard link for a signed-in visitor', async () => {
    expect(await links(signedIn())).toEqual(['/dashboard'])
  })
})
