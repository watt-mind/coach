const DAY = 86_400_000
const past = new Date(Date.now() - DAY)
const future = new Date(Date.now() + DAY)

export const owner = (overrides = {}) => ({
  subscriptionTier: 'FREE',
  subscriptionStatus: 'NONE',
  subscriptionPeriodEnd: null,
  trialEndsAt: null,
  ...overrides
})

/** The start of the day `days` from now, as planned workouts store their date. */
export const inDays = (days: number) => {
  const date = new Date()
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCDate(date.getUTCDate() + days)
  return date
}

type Case = [name: string, user: ReturnType<typeof owner>, grantEndsAt: Date | null]

/** Athletes who may plan structure more than 28 days ahead. */
export const unlimitedAthletes: Case[] = [
  ['an active promotional grant', owner(), future],
  ['an active trial', owner({ trialEndsAt: future }), null],
  ['lifetime access', owner({ subscriptionStatus: 'CONTRIBUTOR' }), null],
  ['a paid plan', owner({ subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' }), null]
]

export const limitedAthletes: Case[] = [
  ['a free plan', owner(), null],
  ['an expired grant', owner(), past],
  ['an expired trial', owner({ trialEndsAt: past }), null],
  [
    'a lapsed paid period',
    owner({
      subscriptionTier: 'PRO',
      subscriptionStatus: 'CANCELED',
      subscriptionPeriodEnd: past
    }),
    null
  ]
]

/** Answers the grant lookup like the database would. */
export const findGrant =
  (endsAt: Date | null) =>
  async ({ where }: any) =>
    endsAt && endsAt > where.endsAt.gt ? { grantedTier: 'PRO', endsAt, campaign: {} } : null
