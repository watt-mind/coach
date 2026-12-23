import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getServerSession } from '../../../../../server/utils/session'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    bugReport: { findUnique: vi.fn() },
    bugReportComment: { findMany: vi.fn() }
  }
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'report-1')
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message || err.statusMessage), { statusCode: err.statusCode })
)

const user = { name: 'Support', email: 'support@example.com', image: null }
const comments = [
  { id: 'c1', type: 'MESSAGE', isAdmin: false, user },
  { id: 'c2', type: 'NOTE', isAdmin: true, user },
  { id: 'c3', type: 'MESSAGE', isAdmin: true, user }
]

const getComments = async () =>
  (
    (await import('../../../../../server/api/profile/bug-reports/[id]/comments.get')).default as any
  )({})

describe('GET /api/profile/bug-reports/[id]/comments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(prisma.bugReport.findUnique).mockResolvedValue({ id: 'report-1' } as any)
    // Applies the type filter and the user field selection like Prisma.
    vi.mocked(prisma.bugReportComment.findMany).mockImplementation((async ({
      where,
      include
    }: any) =>
      comments
        .filter((comment) => !where.type || comment.type === where.type)
        .map((comment) => ({
          ...comment,
          user: Object.fromEntries(
            Object.entries(comment.user).filter(([key]) => include.user.select[key])
          )
        }))) as any)
  })

  it('returns only public messages, in order and without author email', async () => {
    const result = await getComments()

    expect(result.map((comment: any) => comment.id)).toEqual(['c1', 'c3'])
    expect(JSON.stringify(result)).not.toContain('support@example.com')
    expect(prisma.bugReportComment.findMany).toHaveBeenCalledWith({
      where: { bugReportId: 'report-1', type: 'MESSAGE' },
      include: { user: { select: { name: true, image: true } } },
      orderBy: { createdAt: 'asc' }
    })
  })

  it('returns 401 without a session', async () => {
    vi.mocked(getServerSession).mockResolvedValue(null)
    await expect(getComments()).rejects.toMatchObject({ statusCode: 401 })
    expect(prisma.bugReportComment.findMany).not.toHaveBeenCalled()
  })

  it('returns 404 for a report the user does not own', async () => {
    vi.mocked(prisma.bugReport.findUnique).mockResolvedValue(null)
    await expect(getComments()).rejects.toMatchObject({ statusCode: 404 })
    expect(prisma.bugReport.findUnique).toHaveBeenCalledWith({
      where: { id: 'report-1', userId: 'user-1' }
    })
    expect(prisma.bugReportComment.findMany).not.toHaveBeenCalled()
  })
})
