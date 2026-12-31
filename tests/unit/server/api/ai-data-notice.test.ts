import { beforeEach, describe, expect, it, vi } from 'vitest'

const { rows, prisma } = vi.hoisted(() => {
  const rows = new Map<string, any>()
  const matches = (row: any, where: any) =>
    row.userId === where.userId &&
    (where.id === undefined ||
      (typeof where.id === 'string' ? row.id === where.id : row.id !== where.id.not))
  return {
    rows,
    prisma: {
      user: { findUnique: vi.fn() },
      userNotification: {
        findUnique: vi.fn(async ({ where }: any) => rows.get(where.id) ?? null),
        findMany: vi.fn(async () => [...rows.values()]),
        count: vi.fn(async () => rows.size),
        create: vi.fn(async ({ data }: any) => {
          const row = { read: false, ...data }
          rows.set(row.id, row)
          return row
        }),
        updateMany: vi.fn(async ({ where, data }: any) => {
          const hits = [...rows.values()].filter((row) => matches(row, where))
          hits.forEach((row) => Object.assign(row, data))
          return { count: hits.length }
        })
      }
    }
  }
})

let query: Record<string, string> = {}
let body: unknown = {}
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('getQuery', () => query)
vi.stubGlobal('readBody', async () => body)
vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../server/utils/ws-state', () => ({ sendToUser: vi.fn() }))

const list = async () =>
  ((await import('../../../../server/api/notifications/index.get')).default as any)({})
const read = async (context: object = { authType: 'session', session: { user: {} } }) =>
  ((await import('../../../../server/api/notifications/read.patch')).default as any)({
    context
  })

const onChatPage = async (context: object) =>
  ((await import('../../../../server/api/chat/review-notice.get')).default as any)({ context })

describe('notice about who works with data for the AI features', () => {
  beforeEach(() => {
    rows.clear()
    query = {}
    body = {}
    prisma.user.findUnique.mockResolvedValue({ uiLanguage: 'de' })
  })

  it('reaches an athlete once, in their language, with the first page of the inbox', async () => {
    query = { page: '2' }
    await list()
    expect(rows.size).toBe(0)

    query = {}
    const { notifications } = await list()
    await list()
    expect(prisma.userNotification.create).toHaveBeenCalledTimes(1)
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      link: '/privacy#quality-review',
      title: 'Einige Chats werden mit dem KI-Dienst Claude geprüft'
    })
    for (const name of ['Google', 'Microsoft', 'Anthropic']) {
      expect(notifications[0].message).toContain(name)
    }
  })

  it('is in the language of the page, not of the account', async () => {
    const athlete = { authType: 'session', session: { user: {} } }
    query = { lang: 'hu' }
    const hungarian = 'Egyes beszélgetéseket a Claude AI-szolgáltatással ellenőrzünk'
    expect((await onChatPage(athlete)).notice.title).toBe(hungarian)

    query = { lang: 'en' }
    expect((await onChatPage(athlete)).notice.title).toContain('Some chats')
    rows.set('other', { id: 'other', userId: 'user-1', link: '/reports', title: 'Report' })
    const titles = (await list()).notifications.map((n: any) => n.title)
    expect(titles).toEqual([expect.stringContaining('Some chats'), 'Report'])

    query = {}
    expect((await list()).notifications[0].title).toBe(hungarian)
  })

  it('keeps the inbox working when the notice fails', async () => {
    prisma.user.findUnique.mockRejectedValue(new Error('down'))
    await expect(list()).resolves.toMatchObject({ notifications: [] })
  })

  it.each([
    { authType: 'session', session: { user: { isCoaching: true } } },
    { authType: 'session', session: { user: { isImpersonating: true } } },
    { authType: 'api_key' },
    { authType: 'oauth', isOfficialApp: false }
  ])('stays unread when not the athlete reads the inbox (%o)', async (context) => {
    const [notice] = (await list()).notifications
    rows.set('other', { id: 'other', userId: 'user-1', read: false })

    body = { id: notice.id }
    await read(context)
    body = { all: true }
    await read(context)
    expect(rows.get(notice.id).read).toBe(false)
    expect(rows.get('other').read).toBe(true)

    const official = { authType: 'oauth', isOfficialApp: true }
    await read(official)
    expect(rows.get(notice.id).read).toBe(false)
    body = { id: notice.id }
    await read(official)
    expect(rows.get(notice.id).read).toBe(true)
  })

  it('shows on the chat page until the athlete has read it', async () => {
    const athlete = { authType: 'session', session: { user: {} } }
    expect(
      (await onChatPage({ authType: 'session', session: { user: { isCoaching: true } } })).notice
    ).toBeNull()
    expect(rows.size).toBe(0)

    const { notice } = await onChatPage(athlete)
    expect(notice).toMatchObject({ link: '/privacy#quality-review' })
    expect((await onChatPage(athlete)).notice.id).toBe(notice.id)

    body = { id: notice.id }
    await read()
    expect((await onChatPage(athlete)).notice).toBeNull()
  })
})
