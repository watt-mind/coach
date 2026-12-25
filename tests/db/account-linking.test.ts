import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addAppleLogin } from '../../server/utils/apple-account-link'
import {
  addLogin,
  changeLoginsFrom,
  createSessionFor,
  linkConfirmingAccount,
  linkUnconfirmedAccount,
  sessionFingerprint
} from '../../server/utils/auth-account-linking'
import { prisma } from '../../server/utils/db'
import { sendToUser } from '../../server/utils/ws-state'

vi.mock('../../server/utils/ws-state', () => ({
  ACCESS_RESET_EVENT: 'access_reset',
  sendToUser: vi.fn()
}))

const email = 'account-linking@example.com'
const login = (provider: string) => ({
  type: 'oauth',
  provider,
  providerAccountId: `${provider}-1`
})
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('linking a login while access is reset (CW-1177)', () => {
  let userId: string
  let session: { userId: string; fingerprint: string }

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await prisma.user.deleteMany({ where: { email } })
    const user = await prisma.user.create({ data: { email, emailOwnershipConfirmed: false } })
    userId = user.id
    session = { userId, fingerprint: sessionFingerprint('linking') }
    await prisma.session.create({
      data: { userId, sessionToken: 'linking', expires: new Date(Date.now() + 60_000) }
    })
    await prisma.account.create({ data: { userId, ...login('strava') } })
    await prisma.shareToken.create({
      data: { userId, resourceType: 'TELEGRAM_LINK', resourceId: 'x', token: 'held' }
    })
  })
  afterEach(() => void vi.restoreAllMocks())
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email } })
    await prisma.$disconnect()
  })

  const linkApple = () =>
    addAppleLogin(
      { userId, session: session.fingerprint, state: 's', expires: Date.now() + 60_000 },
      { user: { email: 'other@example.com' }, account: login('apple') }
    )
  const linkIntervals = () =>
    changeLoginsFrom(session, (tx) => addLogin(tx, { userId, ...login('intervals') }, null))
  const reset = () => linkConfirmingAccount({ userId, ...login('google') }, email)

  /** Logins that sign in without being connected again. */
  const usable = async () => {
    const where = { userId, confirmationRequiredAt: null }
    const rows = await prisma.account.findMany({ where, orderBy: { provider: 'asc' } })
    return rows.map((row) => row.provider)
  }

  /** Runs `link` while a reset has started but waits for a row that someone else holds. */
  async function duringReset<T>(link: () => Promise<T>): Promise<T> {
    let release!: () => void
    const released = new Promise<void>((resolve) => (release = resolve))
    let held!: () => void
    const isHeld = new Promise<void>((resolve) => (held = resolve))
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "ShareToken" WHERE "token" = 'held' FOR UPDATE`
        held()
        await released
      },
      { timeout: 20_000 }
    )
    await isHeld
    const resetting = reset()
    await pause(500)
    const linking = link()
    expect(await Promise.race([linking, pause(500).then(() => 'waits')])).toBe('waits')
    release()
    await Promise.all([holder, resetting])
    return linking
  }

  it('adds no new login', async () => {
    expect(await duringReset(linkApple)).toBe('failed')
    expect(await usable()).toEqual(['google'])
    expect(await prisma.account.count({ where: { userId, provider: 'apple' } })).toBe(0)
  })

  it('does not connect an earlier login again', async () => {
    await prisma.account.create({ data: { userId, ...login('apple') } })
    expect(await duringReset(linkApple)).toBe('failed')
    expect(await usable()).toEqual(['google'])
  })

  it('adds none of another provider either', async () => {
    expect(await duringReset(linkIntervals)).toBeNull()
    expect(await usable()).toEqual(['google'])
  })

  it('a reset right afterwards suspends the new login', async () => {
    expect(await linkApple()).toBe('linked')
    expect(await usable()).toEqual(['apple', 'strava'])
    await reset()
    expect(await usable()).toEqual(['google'])
    expect(await prisma.session.count({ where: { userId } })).toBe(0)
  })

  const signIn = (tx: Pick<typeof prisma, 'session'> = prisma) =>
    createSessionFor(
      { provider: 'strava', providerAccountId: 'strava-1' },
      'signing-in',
      async () => {
        const expires = new Date(Date.now() + 60_000)
        return tx.session.create({ data: { userId, sessionToken: 'signing-in', expires } })
      }
    )

  it('announces a reset once it is stored (CW-1257)', async () => {
    vi.mocked(sendToUser).mockClear()
    vi.mocked(sendToUser).mockImplementation(async () => {
      expect(await prisma.session.count({ where: { userId } })).toBe(0)
    })
    await reset()
    expect(sendToUser).toHaveBeenNthCalledWith(1, userId, { type: 'access_reset' })
  })

  it('a sign-in that waits for a reset gets no session (CW-1257)', async () => {
    let signingIn!: ReturnType<typeof signIn>
    const lockAndReset = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`
      signingIn = signIn()
      expect(await Promise.race([signingIn, pause(500).then(() => 'waits')])).toBe('waits')
      await tx.account.updateMany({
        where: { userId },
        data: { confirmationRequiredAt: new Date() }
      })
    })
    await lockAndReset
    expect(await signingIn).toBeNull()
    expect(await prisma.session.count({ where: { sessionToken: 'signing-in' } })).toBe(0)
  })

  it('a reset ends the session of a sign-in it has to wait for (CW-1257)', async () => {
    let resetting!: ReturnType<typeof reset>
    await prisma.$transaction(async (tx) => {
      await signIn(tx)
      resetting = reset()
      expect(await Promise.race([resetting, pause(500).then(() => 'waits')])).toBe('waits')
    })
    await resetting
    expect(await prisma.session.count({ where: { userId } })).toBe(0)
  })

  it('a login linked after a reset has to be connected from a session (CW-1257)', async () => {
    const account = { userId, ...login('intervals') }
    const link = () =>
      linkUnconfirmedAccount(account, () => prisma.account.create({ data: account }))
    await link()
    expect(await usable()).toEqual(['intervals', 'strava'])
    await prisma.account.deleteMany({ where: { provider: 'intervals' } })
    await reset()
    await link()
    expect(await usable()).toEqual(['google'])
  })

  it('a sign-in without a reset gets its session (CW-1257)', async () => {
    expect(await signIn()).toMatchObject({ sessionToken: 'signing-in' })
  })

  it('links nothing for a deactivated account', async () => {
    await prisma.user.update({ where: { id: userId }, data: { deactivatedAt: new Date() } })
    expect(await linkApple()).toBe('failed')
  })

  it('refuses the login of another user', async () => {
    const other = await prisma.user.create({ data: { email: `other-${email}` } })
    try {
      await prisma.account.create({ data: { userId: other.id, ...login('apple') } })
      expect(await linkApple()).toBe('in-use')
    } finally {
      await prisma.user.delete({ where: { id: other.id } })
    }
  })
})
