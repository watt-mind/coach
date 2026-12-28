import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  return error
})
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context?.params?.[key])
vi.stubGlobal('getValidatedQuery', async (_event: any, parse: any) => parse({}))

const findMany = vi.fn()
const findFirst = vi.fn()
const findUnique = vi.fn()

vi.stubGlobal('prisma', {
  trainingPlan: {
    findMany,
    findFirst
  },
  shareToken: {
    findUnique
  }
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    trainingPlan: {
      findMany,
      findFirst
    },
    shareToken: {
      findUnique,
      findMany: async () => []
    }
  }
}))

function makeUser() {
  return {
    name: 'Coach Jane',
    image: null,
    visibility: 'Public',
    coachProfileEnabled: true,
    publicAuthorSlug: 'coach-jane',
    publicDisplayName: 'Coach Jane',
    publicBio: 'Helps first-time marathoners.',
    publicLocation: 'Budapest',
    publicWebsiteUrl: 'https://example.com',
    publicSocialLinks: [],
    publicCoachingBrand: 'Summit Endurance'
  }
}

function makePlan(overrides: Record<string, any> = {}) {
  return {
    id: 'plan-1',
    slug: 'starter-marathon',
    name: 'Starter Marathon',
    publicHeadline: 'Build toward your first marathon',
    publicDescription: 'A practical first marathon block.',
    primarySport: 'RUNNING',
    sportSubtype: 'Marathon',
    skillLevel: 'BEGINNER',
    planLanguage: 'English',
    daysPerWeek: 4,
    weeklyVolumeBand: 'MEDIUM',
    goalLabel: 'First marathon',
    difficulty: 4,
    accessState: 'RESTRICTED',
    visibility: 'PUBLIC',
    isFeatured: false,
    equipmentTags: [],
    updatedAt: new Date('2026-03-01T00:00:00Z'),
    createdAt: new Date('2026-03-01T00:00:00Z'),
    user: makeUser(),
    goal: { title: 'Spring Marathon' },
    sampleWeeks: [{ weekId: 'week-1' }],
    blocks: [
      {
        id: 'block-1',
        name: 'Base',
        order: 1,
        type: 'BASE',
        weeks: [
          {
            id: 'week-1',
            weekNumber: 1,
            focus: 'Aerobic build',
            workouts: [{ id: 'w1', dayIndex: 0, title: 'Easy Run', durationSec: 1800, tss: 30 }]
          },
          {
            id: 'week-2',
            weekNumber: 2,
            focus: 'Tempo',
            workouts: [{ id: 'w2', dayIndex: 2, title: 'Tempo Run', durationSec: 3600, tss: 65 }]
          }
        ]
      }
    ],
    ...overrides
  }
}

describe('public plan APIs', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('builds the author once per coach in each catalogue response', async () => {
    const readPage = vi.fn(() => null)
    const plans = Array.from({ length: 60 }, (_, i) =>
      makePlan({
        id: String(i),
        userId: String(i % 2),
        user: {
          ...makeUser(),
          publicDisplayName: 'Coach ' + (i % 2),
          get coachPublicPage() {
            return readPage()
          }
        }
      })
    )
    findMany.mockResolvedValueOnce(plans.slice(0, 2)).mockResolvedValueOnce(plans)
    const { default: list } = await import('../../../../../server/api/public/plans/index.get')
    await list({} as any)
    const reads = readPage.mock.calls.length
    expect(reads).toBeGreaterThan(0)
    readPage.mockClear()

    const result = await list({} as any)
    expect(result.plans).toHaveLength(60)
    expect(result.plans[58]!.author.displayName).toBe('Coach 0')
    expect(result.plans[59]!.author.displayName).toBe('Coach 1')
    expect(readPage).toHaveBeenCalledTimes(reads)
  })

  it('counts weeks without loading week rows or private plan fields', async () => {
    findMany.mockResolvedValue([
      makePlan({ blocks: [{ _count: { weeks: 3 } }, { _count: { weeks: 2 } }] })
    ])
    const mod = await import('../../../../../server/api/public/plans/index.get')
    const result = await mod.default({} as any)
    const query = findMany.mock.calls[0]![0]
    expect.soft(result.plans[0].lengthWeeks).toBe(5)
    expect(query.select.blocks).toEqual({ select: { _count: { select: { weeks: true } } } })
    expect(query.select).not.toHaveProperty('coachNotes')
  })

  it('lists only mapped public plan summaries', async () => {
    findMany.mockResolvedValue([makePlan()])
    const mod = await import('../../../../../server/api/public/plans/index.get')

    const result = await mod.default({} as any)

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          visibility: 'PUBLIC'
        })
      })
    )
    expect(result.plans).toHaveLength(1)
    expect(result.plans[0]).toMatchObject({
      slug: 'starter-marathon',
      lengthWeeks: 2,
      author: {
        slug: 'coach-jane'
      }
    })
  })

  it('shows only curated sample weeks on restricted public detail pages', async () => {
    findFirst.mockResolvedValue(makePlan())
    const mod = await import('../../../../../server/api/public/plans/[slug].get')

    const result = await mod.default({ context: { params: { slug: 'starter-marathon' } } } as any)

    expect(result.plan.previewMode).toBe(true)
    expect(result.plan.blocks[0].weeks).toHaveLength(1)
    expect(result.plan.blocks[0].weeks[0].id).toBe('week-1')
  })

  it('unlocks the full plan for private full-access links', async () => {
    findUnique.mockResolvedValue({
      token: 'share-token',
      userId: 'user-1',
      resourceType: 'TRAINING_PLAN',
      resourceId: 'plan-1',
      accessMode: 'FULL',
      expiresAt: null,
      user: makeUser()
    })
    findFirst.mockResolvedValue(makePlan())

    const mod = await import('../../../../../server/api/public/plans/access/[token].get')
    const result = await mod.default({ context: { params: { token: 'share-token' } } } as any)

    expect(result.plan.fullAccess).toBe(true)
    expect(result.plan.previewMode).toBe(false)
    expect(result.plan.blocks[0].weeks).toHaveLength(2)
  })
})
