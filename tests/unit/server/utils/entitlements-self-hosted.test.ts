import { afterEach, expect, it, vi } from 'vitest'

import { resolveConfiguredEffectiveTier } from '../../../../server/utils/entitlements'

// Background workers have no Nuxt runtime config.
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: undefined }))

const tier = () =>
  resolveConfiguredEffectiveTier({
    subscriptionTier: 'FREE',
    subscriptionStatus: 'NONE',
    subscriptionPeriodEnd: null,
    trialEndsAt: null,
    promotionalGrantTier: null
  } as any)

afterEach(() => {
  vi.unstubAllEnvs()
})

it.each([
  ['PRO', 'true', ''],
  ['FREE', '', ''],
  ['FREE', 'true', 'sk_live_1']
])('a worker gives %s with SELF_HOSTED=%s and the Stripe key "%s"', (expected, selfHosted, key) => {
  vi.stubEnv('SELF_HOSTED', selfHosted)
  vi.stubEnv('STRIPE_SECRET_KEY', key)
  vi.stubEnv('NUXT_STRIPE_SECRET_KEY', '')
  expect(tier()).toBe(expected)
})
