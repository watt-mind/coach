// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import OAuthLoginPage from '../../../../app/pages/oauth/login.vue'

const { navigateToMock, signInMock, routeQuery, authStatus, authUser } = vi.hoisted(() => ({
  routeQuery: {} as Record<string, unknown>,
  navigateToMock: vi.fn(),
  signInMock: vi.fn(),
  authStatus: { value: 'authenticated' as 'authenticated' | 'unauthenticated' },
  authUser: {
    value: {
      id: 'athlete-1',
      name: 'Test Athlete',
      email: 'athlete@example.test',
      image: null
    } as Record<string, unknown> | null
  }
}))

const callbackUrl =
  '/api/oauth/authorize?response_type=code&client_id=mobile-client&redirect_uri=coachwatts%3A%2F%2Foauth%2Fcallback'

vi.mock('@tolgee/vue', async () => {
  const en: Record<string, unknown> = (await import('../../../../app/i18n/en/auth.json')).default
  // Templates call t(key); the script calls t.value(key).
  const translate = (key: string) => (en[key] as string) ?? key
  return { useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }) }
})

mockNuxtImport('navigateTo', () => navigateToMock)
mockNuxtImport('useAuth', () => () => ({
  status: ref(authStatus.value),
  data: ref(authUser.value ? { user: authUser.value } : null),
  signIn: signInMock
}))
mockNuxtImport('useRoute', () => () => ({ query: routeQuery }))

const UButtonStub = defineComponent({
  name: 'UButton',
  props: {
    label: { type: String, default: '' }
  },
  emits: ['click'],
  template: '<button type="button" @click="$emit(\'click\')"><slot />{{ label }}</button>'
})

async function mountPage() {
  const wrapper = await mountSuspended(OAuthLoginPage, {
    shallow: true,
    global: {
      renderStubDefaultSlot: true,
      stubs: {
        UButton: UButtonStub,
        UCard: { template: '<div><slot /></div>' }
      }
    }
  })

  await flushPromises()
  await nextTick()

  return wrapper
}

describe('OAuth login existing-account continuation (CW-734)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeQuery.callbackUrl = callbackUrl
    authStatus.value = 'authenticated'
    authUser.value = {
      id: 'athlete-1',
      name: 'Test Athlete',
      email: 'athlete@example.test',
      image: null
    }
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ name: 'Coach Watts Mobile', logoUrl: null })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('performs a full-document navigation back to the OAuth authorize endpoint', async () => {
    const wrapper = await mountPage()
    const continueButton = wrapper
      .findAllComponents(UButtonStub)
      .find((button) => button.props('label') === 'Continue with this account')

    expect(continueButton).toBeDefined()

    await continueButton!.trigger('click')

    expect(navigateToMock).toHaveBeenCalledTimes(1)
    expect(navigateToMock).toHaveBeenCalledWith(callbackUrl, { external: true })
    expect(signInMock).not.toHaveBeenCalled()
  })

  async function click(label: string) {
    const wrapper = await mountPage()
    const button = wrapper
      .findAllComponents(UButtonStub)
      .find((candidate) => candidate.text().includes(label))
    await button!.trigger('click')
    await flushPromises()
  }

  it.each([
    'https://other.example',
    '//other.example',
    '/\\other.example',
    '/\t/other.example',
    ['https://other.example', callbackUrl]
  ])('uses the dashboard instead of the callback %j', async (value) => {
    routeQuery.callbackUrl = value

    await click('Continue with this account')
    expect(navigateToMock).toHaveBeenCalledWith('/dashboard', { external: true })

    await click('Sign in with Google')
    expect(signInMock).toHaveBeenCalledWith(
      'google',
      expect.objectContaining({ callbackUrl: '/dashboard' })
    )
  })

  it.each([
    [callbackUrl, callbackUrl],
    [callbackUrl.replace('/api', ''), callbackUrl.replace('/api', '')],
    [[callbackUrl, '/settings'], callbackUrl]
  ])('passes the relative callback %j on unchanged', async (value, expected) => {
    routeQuery.callbackUrl = value

    await click('Sign in with Google')
    expect(signInMock).toHaveBeenCalledWith(
      'google',
      expect.objectContaining({ callbackUrl: expected })
    )
  })

  it('returns a cancellation to the authorize endpoint', async () => {
    await click('Cancel')
    expect(navigateToMock).toHaveBeenCalledWith(`${callbackUrl}&action=deny`, { external: true })
  })

  it('returns a cancellation to the authorize endpoint when callbackUrl targets /oauth/authorize', async () => {
    routeQuery.callbackUrl =
      '/oauth/authorize?client_id=third-party&redirect_uri=https%3A%2F%2Fclient.example%2Fcb&state=xyz'

    await click('Cancel')

    expect(navigateToMock).toHaveBeenCalledWith(
      '/api/oauth/authorize?client_id=third-party&redirect_uri=https%3A%2F%2Fclient.example%2Fcb&state=xyz&response_type=code&action=deny',
      { external: true }
    )
  })

  it('renders app details immediately during setup for both signed-in and signed-out visitors', async () => {
    const signedIn = await mountPage()
    expect(signedIn.text()).toContain('Coach Watts Mobile')
    expect(signedIn.text()).toContain('Continue with this account')

    authStatus.value = 'unauthenticated'
    authUser.value = null
    const signedOut = await mountPage()
    expect(signedOut.text()).toContain('Coach Watts Mobile')
    expect(signedOut.text()).not.toContain('Continue with this account')
    expect(signedOut.text()).toContain('Sign in with Google')
  })
})
