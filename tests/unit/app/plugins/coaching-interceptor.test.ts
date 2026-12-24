// @vitest-environment nuxt

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { $fetch } from 'ofetch'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { useCoachingStore } from '../../../../app/stores/coaching'
import plugin from '../../../../app/plugins/coaching-interceptor'

const { auth } = vi.hoisted(() => ({ auth: { data: null as any } }))
mockNuxtImport('useAuth', () => () => auth)

const COOKIE = 'coach_wattz_act_as_user'
const setCookie = (id: string) => (document.cookie = `${COOKIE}=${id}; path=/`)
const META = 'auth.impersonation_meta'
const dropCookie = () => {
  document.cookie = `${COOKIE}=; path=/; max-age=0`
  document.cookie = `${META}=; path=/; max-age=0`
}

const accountChanged = () =>
  new Response(JSON.stringify({ statusCode: 409, data: { code: 'ACCOUNT_CHANGED' } }), {
    status: 409,
    headers: { 'content-type': 'application/json' }
  })

describe('coaching interceptor', () => {
  const network = vi.fn()
  const reload = vi.fn()

  const load = () => {
    setActivePinia(createPinia())
    ;(plugin as any)({})
  }
  const sentHeaders = () => new Headers(network.mock.calls.at(-1)![1].headers)

  beforeEach(() => {
    dropCookie()
    localStorage.clear()
    sessionStorage.clear()
    network.mockReset().mockImplementation(async () => new Response('{}'))
    reload.mockReset()
    auth.data = ref({ user: { id: 'coach-1' } })
    vi.spyOn(window.location, 'reload').mockImplementation(reload)
    vi.stubGlobal('fetch', network)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    dropCookie()
  })

  it('names the account the page was loaded for on writes', async () => {
    load()
    setCookie('athlete-1')
    auth.data.value = { user: { id: 'someone-else' } }

    await $fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'x-custom': 'kept' },
      body: {}
    } as any)

    expect(sentHeaders().get('x-expected-user')).toBe('coach-1')
    expect(sentHeaders().get('x-custom')).toBe('kept')
    expect(sentHeaders().get('x-act-as-user')).toBeNull()
  })

  it('names the athlete in athlete mode, also for plain fetch', async () => {
    setCookie('athlete-1')
    load()

    await $fetch('/api/profile', { method: 'PATCH', body: {} } as any)
    expect(sentHeaders().get('x-expected-user')).toBe('athlete-1')
    expect(sentHeaders().get('x-act-as-user')).toBe('athlete-1')

    await fetch('/api/chat/messages', { method: 'POST' })
    expect(sentHeaders().get('x-expected-user')).toBe('athlete-1')
  })

  it('leaves reads and other origins alone', async () => {
    load()
    await $fetch('/api/profile')
    expect(sentHeaders().get('x-expected-user')).toBeNull()
    await $fetch('https://storage.example.com/upload', { method: 'PUT' } as any)
    expect(sentHeaders().get('x-expected-user')).toBeNull()
  })

  it('reloads once when the server refuses the account', async () => {
    load()
    network.mockImplementation(async () => accountChanged())

    await expect($fetch('/api/profile', { method: 'PATCH' } as any)).rejects.toThrow()
    await fetch('/api/chat/messages', { method: 'POST' })
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload for other conflicts', async () => {
    load()
    network.mockImplementation(async () => new Response('{}', { status: 409 }))
    await expect($fetch('/api/goals', { method: 'POST' } as any)).rejects.toThrow()
    expect(reload).not.toHaveBeenCalled()
  })

  it('leaves athlete mode when the coach has no access any more', async () => {
    setCookie('athlete-1')
    load()
    network.mockImplementation(async () => accountChanged())
    await expect($fetch('/api/profile', { method: 'PATCH' } as any)).rejects.toThrow()
    expect(useCoachingStore().actingAsUserId).toBeNull()
    expect(document.cookie).not.toContain('athlete-1')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('keeps an athlete that another tab opened', async () => {
    setCookie('athlete-1')
    load()
    setCookie('athlete-2')
    network.mockImplementation(async () => accountChanged())
    await expect($fetch('/api/profile', { method: 'PATCH' } as any)).rejects.toThrow()
    expect(document.cookie).toContain('athlete-2')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  const setMeta = (impersonatedUserId: string) =>
    (document.cookie = `${META}=${encodeURIComponent(JSON.stringify({ impersonatedUserId }))}; path=/`)

  it('lets impersonation be ended from a page whose account is out of date', async () => {
    setMeta('deleted-1')
    load()
    await fetch('/api/admin/stop-impersonation', { method: 'POST' })
    expect(sentHeaders().get('x-expected-user')).toBeNull()
    await fetch('/api/profile', { method: 'PATCH' })
    expect(sentHeaders().get('x-expected-user')).toBe('deleted-1')
  })

  it('drops an impersonation cookie that the server no longer accepts', async () => {
    setMeta('deleted-1')
    load()
    network.mockImplementation(async () => accountChanged())
    await fetch('/api/profile', { method: 'PATCH' })
    expect(document.cookie).not.toContain('deleted-1')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('keeps an impersonation that another tab started', async () => {
    setMeta('user-1')
    load()
    setMeta('user-2')
    network.mockImplementation(async () => accountChanged())
    await fetch('/api/profile', { method: 'PATCH' })
    expect(document.cookie).toContain('user-2')
  })
})
