import { describe, expect, it } from 'vitest'
import {
  isTrialActive,
  keepsAccessAfterTrial,
  resolveEffectiveTier
} from '../../../shared/effective-tier'

const now = new Date('2026-07-14T12:00:00.000Z')

describe('resolveEffectiveTier', () => {
  it('returns FREE for users without paid access, trial, or grants', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'FREE',
        subscriptionStatus: 'NONE',
        subscriptionPeriodEnd: null,
        trialEndsAt: null,
        promotionalGrantTier: null,
        now
      })
    ).toBe('FREE')
  })

  it('maps active signup trial to SUPPORTER for FREE users', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'FREE',
        subscriptionStatus: 'NONE',
        subscriptionPeriodEnd: null,
        trialEndsAt: new Date('2026-08-01T00:00:00.000Z'),
        promotionalGrantTier: null,
        now
      })
    ).toBe('SUPPORTER')
  })

  it('ignores expired trials automatically', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'FREE',
        subscriptionStatus: 'NONE',
        subscriptionPeriodEnd: null,
        trialEndsAt: new Date('2026-06-01T00:00:00.000Z'),
        promotionalGrantTier: null,
        now
      })
    ).toBe('FREE')
  })

  it('preserves active paid SUPPORTER subscriptions', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'SUPPORTER',
        subscriptionStatus: 'ACTIVE',
        subscriptionPeriodEnd: new Date('2026-09-01T00:00:00.000Z'),
        trialEndsAt: null,
        promotionalGrantTier: null,
        now
      })
    ).toBe('SUPPORTER')
  })

  it('preserves active paid PRO subscriptions', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'PRO',
        subscriptionStatus: 'ACTIVE',
        subscriptionPeriodEnd: new Date('2026-09-01T00:00:00.000Z'),
        trialEndsAt: null,
        promotionalGrantTier: null,
        now
      })
    ).toBe('PRO')
  })

  it('maps CONTRIBUTOR lifetime grants to PRO regardless of stored tier', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'FREE',
        subscriptionStatus: 'CONTRIBUTOR',
        subscriptionPeriodEnd: null,
        trialEndsAt: null,
        promotionalGrantTier: null,
        now
      })
    ).toBe('PRO')
  })

  it('upgrades FREE users with an active PRO promotional grant', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'FREE',
        subscriptionStatus: 'NONE',
        subscriptionPeriodEnd: null,
        trialEndsAt: null,
        promotionalGrantTier: 'PRO',
        now
      })
    ).toBe('PRO')
  })

  it('upgrades paid SUPPORTER users with a higher PRO promotional grant', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'SUPPORTER',
        subscriptionStatus: 'ACTIVE',
        subscriptionPeriodEnd: new Date('2026-09-01T00:00:00.000Z'),
        trialEndsAt: null,
        promotionalGrantTier: 'PRO',
        now
      })
    ).toBe('PRO')
  })

  it('never downgrades paid PRO users when a promotional grant expires', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'PRO',
        subscriptionStatus: 'ACTIVE',
        subscriptionPeriodEnd: new Date('2026-09-01T00:00:00.000Z'),
        trialEndsAt: null,
        promotionalGrantTier: null,
        now
      })
    ).toBe('PRO')
  })

  it('chooses the highest valid tier across trial and promotional grant', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'FREE',
        subscriptionStatus: 'NONE',
        subscriptionPeriodEnd: null,
        trialEndsAt: new Date('2026-08-01T00:00:00.000Z'),
        promotionalGrantTier: 'PRO',
        now
      })
    ).toBe('PRO')
  })

  it('honors canceled subscriptions during grace period', () => {
    expect(
      resolveEffectiveTier({
        subscriptionTier: 'PRO',
        subscriptionStatus: 'CANCELED',
        subscriptionPeriodEnd: new Date('2026-08-01T00:00:00.000Z'),
        trialEndsAt: null,
        promotionalGrantTier: null,
        now
      })
    ).toBe('PRO')
  })
})

describe('a trial date that is still ahead (CW-750)', () => {
  const past = new Date('2026-07-01T00:00:00.000Z')
  const future = new Date('2026-08-01T00:00:00.000Z')

  it.each([
    // [case, tier, status, period end, trial shown, access]
    ['no plan', 'FREE', 'NONE', null, true, 'SUPPORTER'],
    ['a plan that ended before', 'FREE', 'CANCELED', past, true, 'SUPPORTER'],
    ['a running Supporter plan', 'SUPPORTER', 'ACTIVE', future, false, 'SUPPORTER'],
    ['a running Pro plan', 'PRO', 'ACTIVE', future, false, 'PRO'],
    ['an active plan without end date', 'PRO', 'ACTIVE', null, false, 'PRO'],
    ['a cancelled plan paid until later', 'PRO', 'CANCELED', future, false, 'PRO'],
    ['a store plan in its grace period', 'SUPPORTER', 'PAST_DUE', future, false, 'SUPPORTER'],
    ['a plan without status and with paid time left', 'PRO', 'NONE', future, false, 'PRO'],
    ['lifetime access', 'PRO', 'CONTRIBUTOR', null, false, 'PRO'],
    ['lifetime access without a tier', 'FREE', 'CONTRIBUTOR', null, false, 'PRO'],
    // The trial gives no access here, so it must not be announced either.
    ['an ended plan whose tier is still stored', 'PRO', 'CANCELED', past, false, 'FREE']
  ] as const)('with %s', (_, subscriptionTier, subscriptionStatus, periodEnd, shown, access) => {
    const user = {
      subscriptionTier,
      subscriptionStatus,
      subscriptionPeriodEnd: periodEnd,
      trialEndsAt: future,
      now
    }

    expect(isTrialActive(user)).toBe(shown)
    expect(resolveEffectiveTier(user)).toBe(access)
    // A partner grant raises the access and leaves the trial as it is.
    expect(resolveEffectiveTier({ ...user, promotionalGrantTier: 'PRO' })).toBe('PRO')
    expect(isTrialActive({ ...user, trialEndsAt: past })).toBe(false)
    expect(isTrialActive({ ...user, trialEndsAt: null })).toBe(false)
  })
})

describe('keepsAccessAfterTrial (CW-750)', () => {
  const trialEndsAt = '2026-07-16T12:00:00.000Z'
  const grant = (tier: 'FREE' | 'SUPPORTER' | 'PRO', endsAt: string) => ({ tier, endsAt })

  it.each([
    ['no grant', null, 'NONE', false],
    ['a longer Supporter grant', grant('SUPPORTER', '2026-08-01T00:00:00Z'), 'NONE', true],
    ['a longer Pro grant', grant('PRO', '2026-08-01T00:00:00Z'), 'NONE', true],
    ['a longer grant without access', grant('FREE', '2026-08-01T00:00:00Z'), 'NONE', false],
    ['a grant that ends before the trial', grant('PRO', '2026-07-15T00:00:00Z'), 'NONE', false],
    ['lifetime access', null, 'CONTRIBUTOR', true]
  ] as const)('with %s', (_, promotionalGrant, subscriptionStatus, keeps) => {
    const user = {
      subscriptionTier: 'FREE',
      subscriptionStatus,
      subscriptionPeriodEnd: null,
      promotionalGrant
    } as const
    // The dates arrive as text in the browser.
    expect(keepsAccessAfterTrial({ ...user, trialEndsAt: trialEndsAt as any })).toBe(keeps)
    expect(keepsAccessAfterTrial({ ...user, trialEndsAt: new Date(trialEndsAt) })).toBe(keeps)
  })
})
