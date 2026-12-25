// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useFormat } from '../../../../app/composables/useFormat'

const { authData, cookieRef } = vi.hoisted(() => ({
  authData: { value: null as any },
  cookieRef: { value: null as string | null }
}))

mockNuxtImport('useAuth', () => () => ({ data: ref(authData.value) }))
mockNuxtImport('useCookie', () => () => ref(cookieRef.value))

describe('useFormat timezone resolution', () => {
  beforeEach(() => {
    authData.value = null
    cookieRef.value = null
  })

  it('prefers the authenticated user profile timezone', () => {
    authData.value = { user: { timezone: 'Europe/Budapest' } }
    cookieRef.value = 'America/New_York'
    expect(useFormat().timezone.value).toBe('Europe/Budapest')
  })

  it('uses the persisted timezone cookie when user profile timezone is absent', () => {
    cookieRef.value = 'America/New_York'
    expect(useFormat().timezone.value).toBe('America/New_York')
  })

  it('falls back deterministically to UTC instead of the host Intl timezone', () => {
    expect(useFormat().timezone.value).toBe('UTC')
  })
})
