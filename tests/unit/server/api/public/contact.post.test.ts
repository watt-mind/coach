import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/public/contact.post'

const { sendEmailMock, prismaMock } = vi.hoisted(() => ({
  sendEmailMock: vi.fn(),
  prismaMock: {
    user: {
      findFirst: vi.fn()
    }
  }
}))

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('createError', (err: any) =>
    Object.assign(new Error(err.statusMessage || err.message), err)
  )
  vi.stubGlobal('readBody', async (event: any) => event?.body)
  vi.stubGlobal('getHeader', (event: any, name: string) => event?.headers?.[name])
  vi.stubGlobal('getRequestIP', () => '203.0.113.10')
})

vi.mock('../../../../../server/utils/email', () => ({
  sendEmail: sendEmailMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('POST /api/public/contact', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns 400 on invalid input instead of throwing an unhandled ZodError', async () => {
    await expect(
      handler({
        headers: { 'x-forwarded-for': '198.51.100.1' },
        body: { role: 'coach', slug: 'coach-a', email: 'not-an-email', message: 'Hi' }
      } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it('resolves coach profiles by either coachProfileSlug or publicAuthorSlug', async () => {
    prismaMock.user.findFirst.mockResolvedValue({
      id: 'coach-1',
      name: 'Coach Jane',
      email: 'jane@example.com',
      visibility: 'Public',
      deactivatedAt: null,
      coachProfileEnabled: true,
      coachProfileSlug: null,
      publicAuthorSlug: 'coach-jane',
      coachPublicPage: {
        settings: { displayName: 'Coach Jane', slug: 'coach-jane' },
        sections: [
          {
            id: 'contact',
            type: 'contact',
            enabled: true,
            order: 1,
            content: { formEnabled: true }
          }
        ]
      }
    })

    const res = await handler({
      headers: { 'x-forwarded-for': '198.51.100.2' },
      body: {
        role: 'coach',
        slug: 'coach-jane',
        name: 'Athlete',
        email: 'athlete@example.com',
        message: 'Interested in coaching!'
      }
    } as any)

    expect(res).toEqual({ success: true })
    expect(prismaMock.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ coachProfileSlug: 'coach-jane' }, { publicAuthorSlug: 'coach-jane' }],
          coachProfileEnabled: true,
          deactivatedAt: null
        })
      })
    )
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'jane@example.com'
      })
    )
  })
})
