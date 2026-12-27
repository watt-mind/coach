import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildDefaultCoachPublicProfile } from '../../../../../shared/public-presence'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  return error
})
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context?.params?.[key])

const findFirst = vi.fn()

vi.mock('#auth', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findFirst
    }
  }
}))

function makePlan(id: string, overrides: Record<string, any> = {}) {
  return {
    id,
    slug: `plan-${id}`,
    name: `Plan ${id}`,
    publicHeadline: `Headline ${id}`,
    publicDescription: `Description ${id}`,
    primarySport: 'RUNNING',
    sportSubtype: 'Marathon',
    skillLevel: 'BEGINNER',
    planLanguage: 'English',
    daysPerWeek: 4,
    weeklyVolumeBand: 'MEDIUM',
    goalLabel: null,
    difficulty: 4,
    accessState: 'FREE',
    visibility: 'PUBLIC',
    isFeatured: false,
    equipmentTags: [],
    updatedAt: new Date('2026-04-01T00:00:00Z'),
    createdAt: new Date('2026-04-01T00:00:00Z'),
    user: {
      name: 'Coach Jane',
      image: null,
      publicAuthorSlug: 'legacy-jane',
      publicDisplayName: 'Coach Jane',
      publicBio: 'Bio',
      publicLocation: 'Budapest',
      publicWebsiteUrl: 'https://example.com',
      publicSocialLinks: [],
      publicCoachingBrand: 'Summit',
      coachProfileSlug: 'coach-jane',
      coachPublicPage: {
        settings: {
          enabled: true,
          slug: 'coach-jane',
          displayName: 'Coach Jane',
          ctaUrl: 'https://cal.com/jane',
          featuredPlanMeta: [
            {
              planId: 'plan-featured',
              order: 0,
              highlightWeekId: 'w1',
              coachNote: 'Best for first-time marathoners.'
            }
          ]
        }
      }
    },
    blocks: [{ id: 'b1', weeks: [{ id: 'w1' }] }],
    ...overrides
  }
}

describe('public coach endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('supports legacy slug lookup and splits featured plans', async () => {
    findFirst.mockResolvedValue({
      id: 'user-1',
      name: 'Coach Jane',
      image: null,
      visibility: 'Public',
      publicAuthorSlug: 'legacy-jane',
      publicDisplayName: 'Coach Jane',
      publicBio: 'Bio',
      publicLocation: 'Budapest',
      publicWebsiteUrl: 'https://example.com',
      publicSocialLinks: [],
      publicCoachingBrand: 'Summit',
      coachProfileEnabled: true,
      coachProfileSlug: 'coach-jane',
      coachPublicPage: {
        settings: {
          enabled: true,
          slug: 'coach-jane',
          displayName: 'Coach Jane',
          ctaUrl: 'https://cal.com/jane',
          featuredPlanMeta: [
            {
              planId: 'plan-featured',
              order: 0,
              highlightWeekId: 'w1',
              coachNote: 'Best for first-time marathoners.'
            }
          ]
        }
      },
      trainingPlans: [makePlan('plan-featured'), makePlan('plan-other')]
    })

    const mod = await import('../../../../../server/api/public/coaches/[slug].get')
    const result = await mod.default({ context: { params: { slug: 'legacy-jane' } } } as any)

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.any(Array)
        })
      })
    )
    expect(result.viewer.isOwner).toBe(true)
    expect(result.profile.settings.slug).toBe('coach-jane')
    expect(result.featuredPlans).toHaveLength(1)
    expect(result.featuredPlans[0].highlightedSampleWeekId).toBe('w1')
    expect(result.featuredPlans[0].coachNote).toBe('Best for first-time marathoners.')
    expect(result.remainingPlans).toHaveLength(1)
  })

  const sentinels = {
    about: 'bio-sentinel',
    socials: 'link-sentinel',
    testimonials: 'quote-sentinel',
    gallery: 'gallery-sentinel',
    specialties: 'specialty-sentinel',
    credentials: 'credential-sentinel'
  }

  async function getCoach(hidden: string[]) {
    const page = buildDefaultCoachPublicProfile()
    findFirst.mockResolvedValue({
      id: 'user-1',
      name: 'Coach Jane',
      visibility: 'Public',
      coachProfileEnabled: true,
      coachProfileSlug: 'coach-jane',
      publicBio: 'bio-sentinel',
      publicWebsiteUrl: 'https://example.com/link-sentinel',
      coachPublicPage: {
        ...page,
        settings: {
          ...page.settings,
          enabled: true,
          slug: 'coach-jane',
          bio: 'bio-sentinel',
          websiteUrl: 'https://example.com/link-sentinel',
          socialLinks: [{ label: 'Social', url: 'https://example.com/link-sentinel-social' }],
          specialties: ['specialty-sentinel'],
          credentials: ['credential-sentinel']
        },
        sections: page.sections.map((section) => ({
          ...section,
          enabled: !hidden.includes(section.type)
        })),
        testimonials: [{ id: 't', quote: 'quote-sentinel', authorName: 'A' }],
        media: [
          {
            id: 'g',
            type: 'external',
            url: 'https://example.com/gallery-sentinel.jpg',
            alt: '',
            kind: 'gallery',
            order: 0
          }
        ]
      },
      trainingPlans: [
        makePlan('plan-featured', { isFeatured: true, user: { publicBio: 'bio-sentinel' } }),
        makePlan('plan-other')
      ]
    })

    const mod = await import('../../../../../server/api/public/coaches/[slug].get')
    const result = await mod.default({ context: { params: { slug: 'coach-jane' } } } as any)
    return JSON.stringify(result)
  }

  it('returns the content of every enabled section', async () => {
    const body = await getCoach([])

    for (const sentinel of Object.values(sentinels)) expect(body).toContain(sentinel)
  })

  it('omits the content of hidden sections, plan authors included', async () => {
    const body = await getCoach([...Object.keys(sentinels), 'credibility'])

    for (const sentinel of Object.values(sentinels)) expect(body).not.toContain(sentinel)
  })

  it('keeps the content the credibility section shows', async () => {
    const body = await getCoach(Object.keys(sentinels))

    for (const type of ['testimonials', 'specialties', 'credentials'] as const) {
      expect(body).toContain(sentinels[type])
    }
  })

  it('omits startPage and joinPage configuration from the main coach profile payload', async () => {
    const page = buildDefaultCoachPublicProfile()
    findFirst.mockResolvedValue({
      id: 'user-1',
      name: 'Coach Jane',
      visibility: 'Public',
      coachProfileEnabled: true,
      coachProfileSlug: 'coach-jane',
      coachPublicPage: {
        ...page,
        settings: { ...page.settings, enabled: true, slug: 'coach-jane' },
        startPage: {
          ...page.startPage,
          enabled: false,
          introBody: 'disabled-start-sentinel'
        },
        joinPage: {
          ...page.joinPage,
          enabled: false,
          headline: 'disabled-join-sentinel'
        }
      },
      trainingPlans: []
    })

    const mod = await import('../../../../../server/api/public/coaches/[slug].get')
    const result = await mod.default({ context: { params: { slug: 'coach-jane' } } } as any)
    const serialized = JSON.stringify(result)

    expect(serialized).not.toContain('disabled-start-sentinel')
    expect(serialized).not.toContain('disabled-join-sentinel')
    expect(result.profile).not.toHaveProperty('startPage')
    expect(result.profile).not.toHaveProperty('joinPage')
  })
})
