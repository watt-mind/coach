// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import TrialEndedModal from '../../../../app/components/dashboard/TrialEndedModal.vue'
import { useUserStore } from '../../../../app/stores/user'

const trackModalOpen = vi.hoisted(() => vi.fn())
mockNuxtImport('useAnalytics', () => () => ({ trackModalOpen }))
vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) })
  }
})

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ usage: [] }))
})

it.each([
  ['FREE', 1],
  ['SUPPORTER', 0],
  ['PRO', 0]
])('after the trial, with %s access, opens %i time(s) (CW-750)', async (tier, times) => {
  useUserStore().user = {
    id: 'user-1',
    subscriptionTier: 'FREE',
    subscriptionStatus: 'NONE',
    subscriptionPeriodEnd: null,
    trialEndsAt: new Date(Date.now() - 86_400_000),
    entitlements: { tier }
  } as any
  await mountSuspended(TrialEndedModal)
  await flushPromises()
  expect(trackModalOpen).toHaveBeenCalledTimes(times)
})
