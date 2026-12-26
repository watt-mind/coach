import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { getServerSessionMock, updateMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  updateMock: vi.fn()
}))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/repositories/issuesRepository', () => ({
  issuesRepository: {
    update: updateMock
  }
}))

describe('PATCH /api/issues/[id]', () => {
  let handler: (event: any) => Promise<any>

  beforeAll(async () => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('getRouterParam', () => 'issue-1')
    vi.stubGlobal('readBody', async (event: any) => event.body)
    vi.stubGlobal('createError', (err: any) => {
      const error: any = new Error(err.statusMessage || err.message || 'Error')
      error.statusCode = err.statusCode
      error.statusMessage = err.statusMessage
      return error
    })
    handler = (await import('../../../../../server/api/issues/[id].patch')).default as any
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'user-1' } })
  })

  it('returns 404 when the issue does not exist or is not owned by the caller', async () => {
    updateMock.mockResolvedValue(null)

    await expect(
      handler({
        body: {
          title: 'Updated title',
          description: 'Updated description text here'
        }
      })
    ).rejects.toMatchObject({ statusCode: 404 })
  })
})
