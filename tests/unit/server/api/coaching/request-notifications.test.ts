import { beforeEach, expect, it, vi } from 'vitest'
import { UI_LOCALES } from '../../../../../shared/ui-locale'

const { notify, findUnique, findFirst, requireAuth } = vi.hoisted(() => ({
  notify: vi.fn(),
  findUnique: vi.fn(),
  findFirst: vi.fn(),
  requireAuth: vi.fn()
}))
vi.mock('../../../../../server/utils/notifications', () => ({ createUserNotification: notify }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { user: { findUnique, findFirst } } }))
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth }))
vi.mock('../../../../../server/utils/public-presence', () => ({
  canViewPublicPage: () => true,
  resolveCoachPublicProfile: () => ({})
}))
vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    createCoachingRequestForAthlete: async () => ({ id: 'req', status: 'PENDING' })
  }
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'req')
vi.stubGlobal('readBody', async () => ({}))
vi.stubGlobal('coachingRepository', {
  approveCoachingRequest: async () => ({ request: { athleteId: 'athlete' } }),
  declineCoachingRequest: async () => ({ athleteId: 'athlete' })
})

const approve = (
  await import('../../../../../server/api/coaching/athletes/requests/[requestId]/approve.post')
).default
const decline = (
  await import('../../../../../server/api/coaching/athletes/requests/[requestId]/decline.post')
).default
const request = (await import('../../../../../server/api/public/coaches/[slug]/start/request.post'))
  .default

beforeEach(() => vi.clearAllMocks())

it.each([
  ['request', request, 'coach', 'Neue Coaching-Anfrage'],
  ['approval', approve, 'athlete', 'Coaching-Anfrage angenommen'],
  ['decline', decline, 'athlete', 'Coaching-Anfrage abgelehnt']
] as const)(
  'stores the %s in the reader’s language with a localized fallback for a missing name',
  async (_, handler, recipient, germanTitle) => {
    const titles = new Set<string>()
    const messages = new Set<string>()
    for (const uiLanguage of UI_LOCALES) {
      requireAuth.mockResolvedValue({
        id: recipient === 'coach' ? 'athlete' : 'coach',
        name: 'Alex $&',
        uiLanguage: 'en'
      })
      findFirst.mockResolvedValue({ id: 'coach', uiLanguage })
      findUnique.mockResolvedValue({ uiLanguage })
      await handler({ context: {} } as any)
      const [reader, { title, message }] = notify.mock.lastCall!
      expect(reader).toBe(recipient)
      if (recipient === 'athlete')
        expect(findUnique).toHaveBeenLastCalledWith(
          expect.objectContaining({ where: { id: 'athlete' } })
        )
      if (uiLanguage === 'de') expect(title).toBe(germanTitle)
      expect(message).toContain('Alex $&')
      titles.add(title)
      requireAuth.mockResolvedValue({ id: recipient === 'coach' ? 'athlete' : 'coach', name: null })
      await handler({ context: {} } as any)
      const fallback = notify.mock.lastCall![1].message
      expect(fallback).not.toMatch(/\{name\}|Alex|null|undefined/)
      messages.add(fallback)
    }
    expect(notify).toHaveBeenCalledTimes(UI_LOCALES.length * 2)
    expect(titles.size).toBe(UI_LOCALES.length)
    expect(messages.size).toBe(UI_LOCALES.length)
  }
)
