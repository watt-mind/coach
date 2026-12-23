import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildDefaultAthletePublicProfile } from '../../../../../../shared/public-presence'

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn() }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('getRouterParam', () => 'jane')
vi.mock('#auth', () => ({ getServerSession: vi.fn(async () => null) }))
vi.mock('../../../../../../server/utils/db', () => ({ prisma: { user: { findFirst } } }))

const media = (kind: 'cover' | 'gallery') => ({
  id: kind,
  type: 'external',
  url: `https://example.com/${kind}-sentinel.jpg`,
  alt: kind,
  caption: null,
  order: 0,
  kind
})

function storedPage(hidden: string[]) {
  const page = buildDefaultAthletePublicProfile()
  return {
    ...page,
    settings: {
      ...page.settings,
      enabled: true,
      visibility: 'Public',
      bio: 'bio-sentinel',
      websiteUrl: 'https://example.com/website-sentinel',
      socialLinks: [{ label: 'Social', url: 'https://example.com/social-sentinel' }]
    },
    sections: page.sections.map((section) => ({
      ...section,
      enabled: !hidden.includes(section.type)
    })),
    media: [media('cover'), media('gallery')],
    highlights: [{ id: 'h', title: 'highlight-sentinel' }],
    achievements: [{ id: 'a', title: 'achievement-sentinel' }]
  }
}

async function getProfile(hidden: string[]) {
  findFirst.mockResolvedValue({
    id: 'user-1',
    name: 'Jane',
    image: null,
    athleteProfileEnabled: true,
    athleteProfileSlug: 'jane',
    visibility: 'Public',
    athletePublicPage: storedPage(hidden)
  })
  const { default: handler } =
    await import('../../../../../../server/api/public/athletes/[slug].get')
  return JSON.stringify(await (handler as any)({}))
}

const sentinels = {
  gallery: 'gallery-sentinel',
  highlights: 'highlight-sentinel',
  achievements: 'achievement-sentinel'
}

describe('GET /api/public/athletes/:slug', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns the content of every enabled section', async () => {
    const body = await getProfile([])
    for (const sentinel of Object.values(sentinels)) expect(body).toContain(sentinel)
  })

  it.each(Object.keys(sentinels) as (keyof typeof sentinels)[])(
    'omits %s content when its section is hidden and keeps the rest',
    async (hidden) => {
      const body = await getProfile([hidden])
      for (const [type, sentinel] of Object.entries(sentinels)) {
        if (type === hidden) expect(body).not.toContain(sentinel)
        else expect(body).toContain(sentinel)
      }
      expect(body).toContain('cover-sentinel')
    }
  )

  it('omits the bio with the story section hidden', async () => {
    expect(await getProfile([])).toContain('bio-sentinel')
    expect(await getProfile(['story'])).not.toContain('bio-sentinel')
  })

  it('omits website and social links only with the socials section hidden', async () => {
    const shown = await getProfile([])
    const hidden = await getProfile(['socials', 'links'])

    for (const sentinel of ['website-sentinel', 'social-sentinel']) {
      expect(shown).toContain(sentinel)
      expect(hidden).not.toContain(sentinel)
    }
  })
})
