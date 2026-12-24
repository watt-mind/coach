import { describe, expect, it } from 'vitest'

import {
  getSubscriptionEntitlementEnd,
  getSubscriptionPeriodEnd,
  isSubscriptionEnding
} from '../../../../server/utils/stripe-subscription-period'

const subscription = (itemEnds: (number | undefined)[], rootEnd?: number) =>
  ({
    current_period_end: rootEnd,
    items: { data: itemEnds.map((current_period_end) => ({ current_period_end })) }
  }) as any

describe('getSubscriptionPeriodEnd', () => {
  const itemEnd = 1793601449
  const rootEnd = 1790000000

  it.each([
    ['item-only', subscription([itemEnd]), itemEnd],
    ['root-only', subscription([undefined], rootEnd), rootEnd],
    ['conflicting', subscription([itemEnd], rootEnd), itemEnd],
    ['first of several items', subscription([itemEnd, itemEnd + 100]), itemEnd],
    ['root-only with no items', subscription([], rootEnd), rootEnd]
  ])('resolves the %s period', (_name, input, expected) => {
    expect(getSubscriptionPeriodEnd(input)).toEqual(new Date(expected * 1000))
  })

  it.each([
    ['item and no root period', subscription([undefined])],
    ['items and no root period', subscription([])]
  ])('returns null with an %s', (_name, input) => {
    expect(getSubscriptionPeriodEnd(input)).toBeNull()
  })
})

describe('getSubscriptionEntitlementEnd', () => {
  const end = 1793601449

  it.each(['active', 'trialing', 'past_due', 'canceled'])('keeps the period of %s', (status) => {
    expect(getSubscriptionEntitlementEnd({ ...subscription([end]), status })).toEqual(
      new Date(end * 1000)
    )
  })

  it.each(['unpaid', 'incomplete', 'incomplete_expired', 'paused'])(
    'gives no paid period to %s',
    (status) => {
      expect(getSubscriptionEntitlementEnd({ ...subscription([end], end), status })).toBeNull()
    }
  )
})

describe('a canceled subscription', () => {
  const end = 1793601449
  const canceled = (fields: object) => ({ ...subscription([end]), status: 'active', ...fields })

  it.each([
    [
      'at the period end by the older flag',
      { cancel_at_period_end: true, cancel_at: end },
      true,
      end
    ],
    ['at the period end by date only', { cancel_at_period_end: false, cancel_at: end }, true, end],
    ['within the period', { cancel_at: end - 86_400 }, true, end - 86_400],
    ['after a later renewal', { cancel_at: end + 86_400 }, false, end],
    ['not at all', { cancel_at_period_end: false, cancel_at: null }, false, end]
  ])('ends %s', (_name, fields, isEnding, accessEnd) => {
    const input = canceled(fields) as any
    expect(isSubscriptionEnding(input)).toBe(isEnding)
    expect(getSubscriptionEntitlementEnd(input)).toEqual(new Date(accessEnd * 1000))
  })
})
