import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveCoachPublicProfile } from '../../../../../../server/utils/public-presence'
import { buildDefaultCoachPublicProfile } from '../../../../../../shared/public-presence'

// Stands in for the database: one user row, whose lock is held until the transaction ends.
const db = vi.hoisted(() => {
  const state = { user: {} as Record<string, any>, lock: Promise.resolve() }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 1))
  const user = {
    findUnique: async () => {
      const read = structuredClone(state.user)
      await tick()
      return read
    },
    update: async ({ data }: any) => {
      await tick()
      Object.assign(state.user, structuredClone(data))
    }
  }
  const prisma = {
    user,
    $transaction: async (callback: any) => {
      let release = () => {}
      const $queryRaw = async (sql: TemplateStringsArray) => {
        if (!/FROM "User".*FOR (NO KEY )?UPDATE/.test(sql.join('?'))) return []
        const previous = state.lock
        state.lock = new Promise((resolve) => (release = resolve))
        await previous
        return []
      }
      try {
        return await callback({ user, $queryRaw })
      } finally {
        release()
      }
    }
  }
  return { state, prisma }
})

vi.mock('../../../../../../server/utils/db', () => ({ prisma: db.prisma }))
vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'coach' }))
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const start = (await import('../../../../../../server/api/profile/public/coach/start.patch'))
  .default as any
const join = (await import('../../../../../../server/api/profile/public/coach/join.patch'))
  .default as any

const coach = (await import('../../../../../../server/api/profile/public/coach.patch'))
  .default as any
const legacy = (await import('../../../../../../server/api/profile/public.patch')).default as any

describe('saving the coach start and join pages at the same time', () => {
  beforeEach(() => {
    const page = buildDefaultCoachPublicProfile()
    page.startPage.enabled = true
    page.joinPage.enabled = false
    db.state.user = { id: 'coach', name: 'Coach', coachPublicPage: page }
    db.state.lock = Promise.resolve()
  })

  it.each([
    ['start first', [start, false], [join, true]],
    ['join first', [join, true], [start, false]]
  ])('keeps both changes, %s', async (_name, first: any, second: any) => {
    await Promise.all([first, second].map(([save, enabled]) => save({ body: { enabled } })))

    const saved = resolveCoachPublicProfile(db.state.user)
    expect(saved.startPage!.enabled).toBe(false)
    expect(saved.joinPage!.enabled).toBe(true)
  })

  it.each([
    ['start', start],
    ['join', join]
  ])('saves the %s page next to an older link that is no longer accepted', async (_, save) => {
    db.state.user.coachPublicPage.settings.websiteUrl = 'ftp://coach.example'
    await expect(save({ body: { enabled: true } })).resolves.toMatchObject({ success: true })
  })

  it('answers 404 for a missing user', async () => {
    db.state.user = null as any
    await expect(start({ body: {} })).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('saving the coach profile from an old tab', () => {
  beforeEach(() => {
    const page = buildDefaultCoachPublicProfile()
    page.settings.headline = 'Stored headline'
    db.state.user = { id: 'coach', name: 'Coach', coachPublicPage: page }
    db.state.lock = Promise.resolve()
  })

  it.each([
    ['the profile form', coach, { settings: { slug: 'coach', displayName: 'New name' } }],
    ['the older route', legacy, { publicAuthorSlug: 'coach', publicDisplayName: 'New name' }]
  ])('keeps the start and join pages, from %s', async (_name, save, body) => {
    const old = buildDefaultCoachPublicProfile()
    await start({ body: { trustNote: 'New note' } })

    await Promise.all([
      join({ body: { enabled: true } }),
      save({ body: { ...body, startPage: old.startPage, joinPage: old.joinPage } })
    ])

    const saved = resolveCoachPublicProfile(db.state.user)
    expect(saved.settings.displayName).toBe('New name')
    expect(saved.startPage!.trustNote).toBe('New note')
    expect(saved.joinPage!.enabled).toBe(true)
  })

  it('keeps the parts of the page the older route does not know', async () => {
    await legacy({ body: { publicAuthorSlug: 'coach' } })
    expect(resolveCoachPublicProfile(db.state.user).settings.headline).toBe('Stored headline')
  })

  it('keeps fields left out of the older route and clears the ones sent empty', async () => {
    const socialLinks = [{ label: 'Site', url: 'https://example.com' }]
    await legacy({
      body: {
        enabled: true,
        publicAuthorSlug: 'coach',
        publicBio: 'Bio',
        publicLocation: 'Here',
        publicSocialLinks: socialLinks
      }
    })
    await legacy({ body: { publicDisplayName: 'New name', publicBio: null } })

    expect(db.state.user).toMatchObject({
      coachProfileEnabled: true,
      coachProfileSlug: 'coach',
      publicAuthorSlug: 'coach',
      publicDisplayName: 'New name',
      publicLocation: 'Here',
      publicSocialLinks: socialLinks,
      publicBio: null
    })
  })
})
