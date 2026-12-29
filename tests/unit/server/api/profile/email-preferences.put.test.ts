import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import unsubscribeHandler from '../../../../../server/api/auth/unsubscribe.post'
import { EmailDeliveryService } from '../../../../../server/utils/services/emailDeliveryService'
import { UNCLEAR_UNSUBSCRIBE_UNTIL } from '../../../../../shared/email-notice'
import { getServerSession } from '../../../../../server/utils/session'
import { generateUnsubscribeToken } from '../../../../../server/utils/unsubscribe-token'

// An in-memory database, so unsubscribe, resubscribe and the send gate act on the same rows.
const { db, prismaMock } = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('createError', (error: any) => Object.assign(new Error(), error))
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('getQuery', (event: any) => event.query ?? {})
  vi.stubGlobal('readValidatedBody', async (event: any, parse: any) => parse(event.body))

  const db = {
    users: [] as any[],
    preferences: [] as any[],
    suppressions: [] as any[]
  }
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([key, value]) => row[key] === value)
  const insertSuppression = (data: any) => {
    const row = { active: true, ...data }
    const key = { email: row.email, reason: row.reason, active: row.active }
    if (db.suppressions.some((other) => matches(other, key))) throw new Error('unique constraint')
    db.suppressions.push(row)
  }

  const prismaMock = {
    user: {
      findUnique: vi.fn(async ({ where }: any) => {
        const user = db.users.find((row) => matches(row, where))
        return user
          ? { ...user, emailPreferences: db.preferences.filter((p) => p.userId === user.id) }
          : null
      })
    },
    emailPreference: {
      findUnique: vi.fn(async ({ where }: any) => {
        const row = db.preferences.find((p) => matches(p, where.userId_channel))
        return row ? { ...row } : null
      }),
      findFirst: vi.fn(async ({ where }: any) => {
        const row = db.preferences.find((p) => matches(p, where))
        return row ? { ...row } : null
      }),
      create: vi.fn(async ({ data }: any) => {
        const now = new Date()
        const row = {
          channel: 'EMAIL',
          globalUnsubscribe: false,
          workoutAnalysis: true,
          dailyCoach: false,
          createdAt: now,
          consentUpdatedAt: now,
          ...data
        }
        db.preferences.push(row)
        return { ...row }
      }),
      upsert: vi.fn(async ({ where, update, create }: any) => {
        let row = db.preferences.find((p) => matches(p, where.userId_channel))
        if (row) Object.assign(row, update)
        else {
          const now = new Date()
          row = {
            channel: 'EMAIL',
            globalUnsubscribe: false,
            workoutAnalysis: true,
            dailyCoach: false,
            createdAt: now,
            consentUpdatedAt: now,
            ...create
          }
          db.preferences.push(row)
        }
        return { ...row }
      })
    },
    emailSuppression: {
      findFirst: vi.fn(async ({ where }: any) => {
        return db.suppressions.find((row) => matches(row, where)) ?? null
      }),
      upsert: vi.fn(async ({ where, update, create }: any) => {
        const row = db.suppressions.find((other) => matches(other, where.email_reason_active))
        if (row) Object.assign(row, update)
        else insertSuppression({ updatedAt: new Date(), ...create })
      }),
      findMany: vi.fn(async ({ where }: any) => {
        return db.suppressions.filter((row) => matches(row, where))
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        for (const row of db.suppressions) if (matches(row, where)) Object.assign(row, data)
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        db.suppressions = db.suppressions.filter((row) => !matches(row, where))
      })
    },
    emailDelivery: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async () => ({ id: 'delivery-1' }))
    },
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(async (run: any) => run(prismaMock))
  }

  return { db, prismaMock }
})

vi.mock('../../../../../server/utils/db', () => ({ prisma: prismaMock }))
vi.mock('../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))

const EMAIL = 'rider@example.com'
const OWN_ROW = { email: EMAIL, reason: 'MANUAL', source: 'unsubscribe_page', active: true }

// What the settings page sends: every field, with every save.
const settings = (overrides: Record<string, unknown> = {}) => ({
  workoutAnalysis: true,
  marketing: false,
  globalUnsubscribe: false,
  ...overrides
})

let save: (event: any) => Promise<any>
let load: (event: any) => Promise<any>
let notice: (event: any) => Promise<any>

const signIn = (user: Record<string, unknown> = {}) =>
  vi.mocked(getServerSession).mockResolvedValue({
    user: { id: 'user-1', isAdmin: false, ...user },
    expires: ''
  })

const unsubscribe = () =>
  (unsubscribeHandler as any)({ body: { token: generateUnsubscribeToken('user-1') } })

const sendOptionalEmail = () =>
  EmailDeliveryService.runSendEmail({
    userId: 'user-1',
    templateKey: 'WorkoutAnalysisReady',
    eventKey: 'ANALYSIS',
    audience: 'ENGAGEMENT',
    subject: 'Ready',
    props: { workoutTitle: 'Ride' }
  })

beforeAll(async () => {
  save = (await import('../../../../../server/api/profile/email-preferences.put')).default as any
  load = (await import('../../../../../server/api/profile/email-preferences.get')).default as any
  notice = (await import('../../../../../server/api/profile/email-notice.get')).default as any
})

beforeEach(() => {
  vi.stubEnv('INTERNAL_API_TOKEN', 'internal-test-token')
  vi.stubEnv('DISABLE_EMAILS', 'true')
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => ({ html: '<p></p>', text: '' }) }))
  )
  db.users = [{ id: 'user-1', email: EMAIL, emailStatus: 'VALID' }]
  db.preferences = []
  db.suppressions = []
  signIn()
})

afterAll(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('GET /api/profile/email-preferences', () => {
  it.each([
    ['off when it is only the old default', '2026-06-01T10:00:00.004Z', false],
    ['on when the athlete saved it', '2026-06-01T10:05:00Z', true]
  ])('shows the daily email as %s (CW-1346)', async (_name, consentUpdatedAt, dailyCoach) => {
    const row = {
      userId: 'user-1',
      channel: 'EMAIL',
      dailyCoach: true,
      createdAt: new Date('2026-06-01T10:00:00Z'),
      consentUpdatedAt: new Date(consentUpdatedAt)
    }
    db.preferences = [row]

    expect(await load({})).toMatchObject({ dailyCoach })
    expect(db.preferences).toEqual([row])
  })
})

describe('PUT /api/profile/email-preferences resubscribe', () => {
  it('lets optional email queue again, over repeated cycles', async () => {
    for (let cycle = 0; cycle < 3; cycle++) {
      await unsubscribe()
      expect(await sendOptionalEmail()).toBeUndefined()

      const saved = await save({ body: settings() })

      expect(saved).toMatchObject({ globalUnsubscribe: false, workoutAnalysis: true })
      expect(saved.consentUpdatedAt).toBeInstanceOf(Date)
      expect(db.suppressions).toEqual([])
      expect(await sendOptionalEmail()).toMatchObject({ success: true, status: 'QUEUED' })
    }
  })

  it('does not collide with an earlier inactive row', async () => {
    const inactive = { ...OWN_ROW, active: false }
    db.suppressions = [inactive]
    await unsubscribe()

    await save({ body: settings() })

    expect(db.suppressions).toEqual([inactive])
  })

  it('keeps the send gates for category preferences and email status', async () => {
    await unsubscribe()
    await save({ body: settings({ workoutAnalysis: false }) })
    expect(await sendOptionalEmail()).toBeUndefined()

    await save({ body: settings() })
    db.users[0].emailStatus = 'BOUNCED'
    expect(await sendOptionalEmail()).toBeUndefined()
  })

  it('leaves every other suppression in place', async () => {
    const others = [
      { ...OWN_ROW, reason: 'BOUNCE', source: 'webhook' },
      { ...OWN_ROW, reason: 'COMPLAINT', source: 'webhook' },
      { ...OWN_ROW, email: 'other@example.com' }
    ]
    db.suppressions = [...others]
    await unsubscribe()

    await save({ body: settings() })

    expect(db.suppressions).toEqual(others)
  })

  it('leaves a MANUAL suppression from another source in place', async () => {
    const manual = { ...OWN_ROW, source: 'manual' }
    db.suppressions = [manual]
    await unsubscribe()

    await save({ body: settings() })

    expect(db.suppressions).toEqual([manual])
  })

  it.each([
    ['omitted', { workoutAnalysis: true }],
    ['true', settings({ globalUnsubscribe: true })]
  ])('does not clear when globalUnsubscribe is %s', async (_label, body) => {
    await unsubscribe()

    await save({ body })

    expect(db.suppressions).toMatchObject([OWN_ROW])
  })

  it('keeps a suppression when a save leaves globalUnsubscribe out', async () => {
    db.preferences = [{ userId: 'user-1', channel: 'EMAIL', globalUnsubscribe: false }]
    db.suppressions = [OWN_ROW]

    await save({ body: { marketing: true } })

    expect(db.suppressions).toMatchObject([OWN_ROW])
  })

  it('shows a leftover suppression as unsubscribed and lets the person clear it', async () => {
    db.preferences = [{ userId: 'user-1', channel: 'EMAIL', globalUnsubscribe: false }]
    db.suppressions = [OWN_ROW]

    expect(await load({})).toMatchObject({ globalUnsubscribe: true })

    await save({ body: settings() })

    expect(db.suppressions).toEqual([])
    expect(await load({})).toMatchObject({ globalUnsubscribe: false })
  })

  it('keeps category choices through unsubscribe and resubscribe', async () => {
    await save({ body: { workoutAnalysis: true, marketing: true } })
    await unsubscribe()
    await save({ body: { globalUnsubscribe: false } })

    expect(db.preferences[0]).toMatchObject({ workoutAnalysis: true, marketing: true })
  })

  it.each([
    ['an impersonating admin', { isImpersonating: true }],
    ['a coach acting as the athlete', { isCoaching: true }]
  ])('rejects %s and writes nothing', async (_label, flags) => {
    await unsubscribe()
    const preferences = structuredClone(db.preferences)
    signIn(flags)

    await expect(save({ body: settings() })).rejects.toMatchObject({ statusCode: 403 })

    expect(db.preferences).toEqual(preferences)
    expect(db.suppressions).toMatchObject([OWN_ROW])
  })

  it('writes nothing for an invalid payload or an anonymous request', async () => {
    await unsubscribe()
    const preferences = structuredClone(db.preferences)

    await expect(save({ body: settings({ marketing: 'yes' }) })).rejects.toThrow()
    vi.mocked(getServerSession).mockResolvedValue(null)
    await expect(save({ body: settings() })).rejects.toMatchObject({ statusCode: 401 })

    expect(db.preferences).toEqual(preferences)
    expect(db.suppressions).toMatchObject([OWN_ROW])
  })

  it('keeps an explicit dailyCoach choice on the first save and on an immediate save after GET', async () => {
    await save({ body: settings({ dailyCoach: true }) })
    expect(await load({})).toMatchObject({ dailyCoach: true })

    db.preferences = []
    expect(await load({})).toMatchObject({ dailyCoach: false })
    await save({ body: settings({ dailyCoach: true }) })
    expect(await load({})).toMatchObject({ dailyCoach: true })
  })

  it('keeps dailyCoach off when a partial save updates another field on an untouched legacy row', async () => {
    const t = new Date('2026-06-01T10:00:00Z')
    db.preferences = [
      {
        userId: 'user-1',
        channel: 'EMAIL',
        dailyCoach: true,
        createdAt: t,
        consentUpdatedAt: t
      }
    ]

    await save({ body: { marketing: true } })
    expect(await load({})).toMatchObject({ dailyCoach: false, marketing: true })
  })
})

describe('GET /api/profile/email-notice', () => {
  const before = new Date(UNCLEAR_UNSUBSCRIBE_UNTIL.getTime() - 1000)
  const oldRow = { ...OWN_ROW, updatedAt: before }

  beforeEach(() => {
    vi.useFakeTimers({ now: UNCLEAR_UNSUBSCRIBE_UNTIL.getTime() + 1000 })
    db.preferences = [
      {
        userId: 'user-1',
        channel: 'EMAIL',
        globalUnsubscribe: true,
        dailyCoach: false,
        createdAt: before,
        consentUpdatedAt: before
      }
    ]
    db.suppressions = [{ ...oldRow }]
  })
  afterEach(() => vi.useRealTimers())

  it.each([
    ['on', false],
    ['off', true]
  ])('asks until the person answers with %s', async (_label, globalUnsubscribe) => {
    expect(await notice({})).toMatchObject({ show: true })

    await save({ body: { globalUnsubscribe } })

    expect(await notice({})).toMatchObject({ show: false })
    expect(await load({})).toMatchObject({ globalUnsubscribe })
  })

  it('takes a second unsubscribe after that time as an answer', async () => {
    await unsubscribe()
    expect(await notice({})).toMatchObject({ show: false })
  })

  it.each([
    ['only unsubscribed', 0, false],
    ['saved the settings afterwards', 60_000, true]
  ])('knows a daily email as chosen when the person %s: %#', async (_label, later, chosen) => {
    Object.assign(db.preferences[0], {
      dailyCoach: true,
      createdAt: new Date('2026-05-01T10:00:00Z'),
      consentUpdatedAt: new Date(before.getTime() + later)
    })
    expect(await notice({})).toEqual({ show: true, dailyChosen: chosen })
  })

  it('still asks after another preference was saved', async () => {
    await save({ body: { marketing: false } })
    expect(await notice({})).toMatchObject({ show: true })
  })

  it.each([
    ['nobody unsubscribed', []],
    ['the address only bounced', [{ ...oldRow, reason: 'BOUNCE', source: 'webhook' }]],
    ['the unsubscribe came later', [{ ...OWN_ROW, updatedAt: UNCLEAR_UNSUBSCRIBE_UNTIL }]],
    ['support switched the emails off', [{ ...oldRow, source: 'manual' }]],
    ['the address bounced too', [oldRow, { ...oldRow, reason: 'BOUNCE', source: 'webhook' }]],
    ['it belongs to someone else', [{ ...oldRow, email: 'other@example.com' }]]
  ])('does not ask when %s', async (_label, rows) => {
    db.suppressions = rows
    expect(await notice({})).toMatchObject({ show: false })
  })

  it.each([{ isImpersonating: true }, { isCoaching: true }])(
    'does not ask someone who acts for the athlete: %o',
    async (flags) => {
      signIn(flags)
      expect(await notice({})).toMatchObject({ show: false })
    }
  )

  it('needs a sign-in', async () => {
    vi.mocked(getServerSession).mockResolvedValue(null)
    await expect(notice({})).rejects.toMatchObject({ statusCode: 401 })
  })
})

describe('POST /api/auth/unsubscribe', () => {
  it('does not turn the old default of the daily email into a choice', async () => {
    const created = new Date('2026-06-01T10:00:00Z')
    db.preferences = [
      {
        userId: 'user-1',
        channel: 'EMAIL',
        dailyCoach: true,
        createdAt: created,
        consentUpdatedAt: created
      }
    ]

    await unsubscribe()
    await save({ body: { globalUnsubscribe: false } })

    expect(await load({})).toMatchObject({ globalUnsubscribe: false, dailyCoach: false })
  })

  it('accepts the request that a mail app sends for its own unsubscribe button', async () => {
    await (unsubscribeHandler as any)({
      query: { token: generateUnsubscribeToken('user-1') },
      body: { 'List-Unsubscribe': 'One-Click' }
    })

    expect(db.preferences).toMatchObject([{ userId: 'user-1', globalUnsubscribe: true }])
  })

  it('succeeds without writing preferences when the user account no longer exists', async () => {
    db.users = []
    prismaMock.emailPreference.upsert.mockClear()
    prismaMock.emailSuppression.upsert.mockClear()

    const result = await unsubscribe()

    expect(result).toMatchObject({ success: true })
    expect(prismaMock.emailPreference.upsert).not.toHaveBeenCalled()
    expect(prismaMock.emailSuppression.upsert).not.toHaveBeenCalled()
    expect(db.preferences).toEqual([])
    expect(db.suppressions).toEqual([])
  })
})
