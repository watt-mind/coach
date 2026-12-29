import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveModelPreference } from '../../../../server/utils/ai-model-access'

const { findUser, findGrant } = vi.hoisted(() => ({ findUser: vi.fn(), findGrant: vi.fn() }))
const runtime = vi.hoisted(() => ({ config: undefined as (() => unknown) | undefined }))
vi.mock('#app/nuxt', () => ({
  get useRuntimeConfig() {
    return runtime.config
  }
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: findUser },
    partnerCampaignRedemption: { findFirst: findGrant }
  }
}))

const DAY = 24 * 60 * 60 * 1000
const free = {
  subscriptionTier: 'FREE',
  subscriptionStatus: 'NONE',
  subscriptionPeriodEnd: null,
  trialEndsAt: null
}

describe('resolveModelPreference', () => {
  beforeEach(() => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test')
    runtime.config = () => ({ stripeSecretKey: 'sk_test' })
    findGrant.mockResolvedValue(null)
    findUser.mockReset()
  })
  afterEach(() => void vi.unstubAllEnvs())

  it.each([
    ['Free', free],
    ['Supporter', { ...free, subscriptionTier: 'SUPPORTER', subscriptionStatus: 'ACTIVE' }],
    [
      'an ended Pro plan',
      {
        ...free,
        subscriptionTier: 'PRO',
        subscriptionStatus: 'CANCELED',
        subscriptionPeriodEnd: new Date(Date.now() - DAY)
      }
    ],
    ['an unknown user', null]
  ])('gives %s the quick level', async (_name, user) => {
    findUser.mockResolvedValue(user)
    await expect(resolveModelPreference('u', 'pro')).resolves.toBe('flash')
    await expect(resolveModelPreference('u', 'experimental')).resolves.toBe('flash')
  })

  it.each([
    // Plans of the old Stripe account are stored the same way.
    ['Pro', { ...free, subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' }],
    ['lifetime access', { ...free, subscriptionTier: 'PRO', subscriptionStatus: 'CONTRIBUTOR' }],
    [
      'a canceled Pro plan that is paid for longer',
      {
        ...free,
        subscriptionTier: 'PRO',
        subscriptionStatus: 'CANCELED',
        subscriptionPeriodEnd: new Date(Date.now() + DAY)
      }
    ]
  ])('keeps the choice with %s', async (_name, user) => {
    findUser.mockResolvedValue(user)
    await expect(resolveModelPreference('u', 'pro')).resolves.toBe('pro')
    await expect(resolveModelPreference('u', 'experimental')).resolves.toBe('experimental')
  })

  it('counts a promotional plan', async () => {
    findUser.mockResolvedValue(free)
    findGrant.mockResolvedValue({ grantedTier: 'PRO', endsAt: new Date(), campaign: {} })
    await expect(resolveModelPreference('u', 'pro')).resolves.toBe('pro')
  })

  it('asks for nothing when the quick level is chosen', async () => {
    await expect(resolveModelPreference('u', 'flash')).resolves.toBe('flash')
    expect(findUser).not.toHaveBeenCalled()
  })

  it('keeps the choice on servers that sell nothing', async () => {
    findUser.mockResolvedValue(free)
    runtime.config = () => ({ stripeSecretKey: '' })
    await expect(resolveModelPreference('u', 'pro')).resolves.toBe('pro')

    // A background worker has no runtime config.
    runtime.config = undefined
    await expect(resolveModelPreference('u', 'pro')).resolves.toBe('flash')
    vi.stubEnv('STRIPE_SECRET_KEY', '')
    vi.stubEnv('NUXT_STRIPE_SECRET_KEY', '')
    // Nor does a hosted one have to know the Stripe key: without it the plan still counts.
    await expect(resolveModelPreference('u', 'pro')).resolves.toBe('flash')
    vi.stubEnv('SELF_HOSTED', 'true')
    await expect(resolveModelPreference('u', 'pro')).resolves.toBe('pro')
  })
})
