import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getServerSession } from '../../../../../../server/utils/session'
import { prisma } from '../../../../../../server/utils/db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any) => event.params.id)
vi.stubGlobal('readValidatedBody', async (event: any, parse: any) => parse(event.body))
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('../../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    trainingPlan: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    teamMember: { findFirst: vi.fn() },
    trainingPlanPublicSampleWeek: { deleteMany: vi.fn(), createMany: vi.fn() },
    $transaction: vi.fn()
  }
}))
const handler = async (body: any) => {
  const { default: run } =
    await import('../../../../../../server/api/library/plans/[id]/publication.patch')
  return run({ params: { id: 'plan' }, body } as any)
}
const metadata = {
  slug: 'base-plan',
  publicDescription: 'A useful plan',
  primarySport: 'Ride',
  skillLevel: 'BEGINNER',
  accessState: 'FREE'
}
let plan: any
function noWrites() {
  expect(prisma.$transaction).not.toHaveBeenCalled()
  expect(prisma.trainingPlan.update).not.toHaveBeenCalled()
  expect(prisma.trainingPlanPublicSampleWeek.deleteMany).not.toHaveBeenCalled()
  expect(prisma.trainingPlanPublicSampleWeek.createMany).not.toHaveBeenCalled()
}
describe('plan publication team authorization', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    plan = {
      id: 'plan',
      name: 'Base',
      userId: 'owner',
      visibility: 'PRIVATE',
      teamId: null,
      ...metadata,
      sampleWeeks: [{ weekId: 'week' }],
      blocks: [{ weeks: [{ id: 'week' }] }]
    }
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'owner' } } as any)
    vi.mocked(prisma.trainingPlan.findFirst).mockImplementation((async () => plan) as any)
    vi.mocked(prisma.trainingPlan.findMany).mockResolvedValue([])
    vi.mocked(prisma.teamMember.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
    vi.mocked(prisma.trainingPlan.update).mockResolvedValue(plan)
  })
  it('shares a team draft without public marketing fields', async () => {
    plan.publicDescription = null
    plan.primarySport = null
    plan.skillLevel = null
    vi.mocked(prisma.teamMember.findFirst).mockResolvedValue({ role: 'ATHLETE' } as any)
    await expect(
      handler({ visibility: 'TEAM', teamId: 'team', accessState: 'PRIVATE' })
    ).resolves.toMatchObject({ success: true })
  })
  it('rejects private access for a public listing', async () => {
    await expect(handler({ visibility: 'PUBLIC', accessState: 'PRIVATE' })).rejects.toMatchObject({
      statusCode: 400
    })
    noWrites()
  })
  it.each(['missing', 'INACTIVE', 'different-team', 'unknown-team'])(
    'rejects %s membership before writes',
    async (membership) => {
      // Simulate the filtered database query, including memberships in other teams.
      vi.mocked(prisma.teamMember.findFirst).mockImplementation((async ({ where }: any) => {
        const member =
          membership === 'missing' || membership === 'unknown-team'
            ? null
            : {
                userId: 'owner',
                teamId: membership === 'different-team' ? 'other' : 'target',
                status: membership === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE'
              }
        return member &&
          Object.entries(where).every(([key, value]) => (member as any)[key] === value)
          ? (member as any)
          : null
      }) as any)
      await expect(
        handler({ ...metadata, visibility: 'TEAM', teamId: 'target', sampleWeekIds: ['week'] })
      ).rejects.toMatchObject({ statusCode: 403 })
      noWrites()
    }
  )
  it.each([undefined, null, '', '   '])('rejects empty effective target %s', async (teamId) => {
    await expect(handler({ visibility: 'TEAM', teamId })).rejects.toMatchObject({ statusCode: 400 })
    noWrites()
  })
  it.each([{ visibility: 'TEAM' }, { teamId: 'target' }, {}, { teamId: null }])(
    'validates partial TEAM patches %j',
    async (body) => {
      plan.visibility = body.visibility ? 'PRIVATE' : 'TEAM'
      plan.teamId = 'target'
      await expect(handler(body)).rejects.toMatchObject({
        statusCode: body.teamId === null ? 400 : 403
      })
      noWrites()
    }
  )
  it('allows ACTIVE owner membership without a staff role and preserves sample week filtering', async () => {
    vi.mocked(prisma.teamMember.findFirst).mockResolvedValue({ role: 'ATHLETE' } as any)
    const result = await handler({
      ...metadata,
      visibility: 'TEAM',
      teamId: 'target',
      sampleWeekIds: ['week', 'foreign']
    })
    expect(prisma.teamMember.findFirst).toHaveBeenCalledWith({
      where: { userId: 'owner', teamId: 'target', status: 'ACTIVE' }
    })
    expect(result.sampleWeekIds).toEqual(['week'])
    expect(prisma.trainingPlanPublicSampleWeek.createMany).toHaveBeenCalledWith({
      data: [{ planId: 'plan', weekId: 'week' }]
    })
  })
  it.each([[['new-week']], [['week', 'new-week']]])(
    'accepts just-persisted restricted samples %j',
    async (sampleWeekIds) => {
      plan.blocks[0].weeks.push({ id: 'new-week' })
      await expect(
        handler({ ...metadata, visibility: 'PUBLIC', accessState: 'RESTRICTED', sampleWeekIds })
      ).resolves.toMatchObject({ sampleWeekIds })
    }
  )
  it.each(['PRIVATE', 'PUBLIC'])('preserves %s publication', async (visibility) => {
    await expect(handler({ ...metadata, visibility })).resolves.toMatchObject({ success: true })
    expect(prisma.teamMember.findFirst).not.toHaveBeenCalled()
    expect(prisma.trainingPlanPublicSampleWeek.deleteMany).not.toHaveBeenCalled()
  })
  it('keeps the sample weeks of a restricted plan on a visibility-only save', async () => {
    plan.accessState = 'RESTRICTED'
    await expect(handler({ visibility: 'PUBLIC' })).resolves.toMatchObject({
      sampleWeekIds: ['week']
    })
    expect(prisma.trainingPlanPublicSampleWeek.deleteMany).not.toHaveBeenCalled()
    expect(prisma.trainingPlanPublicSampleWeek.createMany).not.toHaveBeenCalled()
  })
  it('removes the sample weeks when an empty list is sent', async () => {
    await handler({ visibility: 'PUBLIC', sampleWeekIds: [] })
    expect(prisma.trainingPlanPublicSampleWeek.deleteMany).toHaveBeenCalledTimes(1)
    expect(prisma.trainingPlanPublicSampleWeek.createMany).not.toHaveBeenCalled()
  })
  const writtenSlug = () => vi.mocked(prisma.trainingPlan.update).mock.calls[0]![0].data.slug

  it('leaves a custom slug alone on a visibility-only save', async () => {
    plan.slug = 'My_Custom-Slug'
    await handler({ visibility: 'PUBLIC', teamId: null })
    expect(writtenSlug()).toBeUndefined()
  })
  it('leaves a custom slug alone when the form sends it back', async () => {
    plan.slug = 'My_Custom-Slug'
    await handler({ ...metadata, visibility: 'PUBLIC', slug: 'My_Custom-Slug' })
    expect(writtenSlug()).toBeUndefined()
  })
  it('refuses a slug with nothing usable in it', async () => {
    await expect(handler({ visibility: 'PUBLIC', slug: '???' })).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining('address is not valid')
    })
    noWrites()
  })
  it('names everything that is missing at once', async () => {
    Object.assign(plan, { publicDescription: null, primarySport: null, skillLevel: null })
    await expect(
      handler({ visibility: 'PUBLIC', accessState: 'RESTRICTED', sampleWeekIds: [] })
    ).rejects.toMatchObject({
      statusCode: 400,
      data: { missing: ['primarySport', 'skillLevel', 'publicDescription', 'sampleWeekIds'] }
    })
    noWrites()
  })
  it('normalizes a slug that is sent', async () => {
    await handler({ visibility: 'PUBLIC', slug: 'New Link' })
    expect(writtenSlug()).toBe('new-link')
  })
  it('makes a slug from the name only for a plan without one', async () => {
    plan.slug = null
    plan.name = 'Base Block'
    await handler({ visibility: 'PUBLIC' })
    expect(writtenSlug()).toBe('base-block')
  })
  it.each([undefined, 'base-block'])(
    'numbers a slug made from the name when other plans have it (sent: %s)',
    async (slug) => {
      plan.slug = null
      plan.name = 'Base Block'
      vi.mocked(prisma.trainingPlan.findMany).mockResolvedValue([
        { slug: 'base-block' },
        { slug: 'base-block-2' }
      ] as any)
      await handler({ visibility: 'PUBLIC', slug })
      expect(writtenSlug()).toBe('base-block-3')
    }
  )
  it('tries another number when the slug was taken in the meantime', async () => {
    plan.slug = null
    plan.name = 'Base Block'
    vi.mocked(prisma.trainingPlan.findMany)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ slug: 'base-block' }] as any)
    vi.mocked(prisma.trainingPlan.update).mockRejectedValueOnce({ code: 'P2002' })
    await expect(handler({ visibility: 'PUBLIC' })).resolves.toMatchObject({ success: true })
    expect(vi.mocked(prisma.trainingPlan.update).mock.calls[1]![0].data.slug).toBe('base-block-2')
  })
  it('gives a private plan no slug', async () => {
    plan.slug = null
    await handler({ visibility: 'PRIVATE', slug: null })
    expect(writtenSlug()).toBeUndefined()
  })
  it('publishes a plan whose name has no letters for a link', async () => {
    plan.slug = null
    plan.name = '训练计划'
    await handler({ visibility: 'PUBLIC' })
    expect(writtenSlug()).toBe('training-plan')
  })
  it('reports a slug that another plan has', async () => {
    vi.mocked(prisma.trainingPlan.update).mockRejectedValue({ code: 'P2002' })
    await expect(handler({ visibility: 'PUBLIC', slug: 'taken' })).rejects.toMatchObject({
      statusCode: 409
    })
  })
  it('preserves required metadata validation', async () => {
    await expect(handler({ visibility: 'PUBLIC', publicDescription: '' })).rejects.toMatchObject({
      statusCode: 400
    })
    noWrites()
  })
  it('keeps the texts of an older public plan with private access editable', async () => {
    Object.assign(plan, { visibility: 'PUBLIC', accessState: 'PRIVATE' })
    const texts = { publicDescription: 'New text', visibility: 'PUBLIC', accessState: 'PRIVATE' }
    await expect(handler(texts)).resolves.toMatchObject({ success: true })
    await expect(handler({ ...texts, accessState: 'FREE', slug: '' })).resolves.toBeTruthy()
    plan.primarySport = null
    await expect(handler({ accessState: 'FREE' })).rejects.toMatchObject({ statusCode: 400 })
  })
  it('lets a coach share their own template while acting, as a member of their own team', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: 'athlete', originalUserId: 'owner', isCoaching: true }
    } as any)
    vi.mocked(prisma.teamMember.findFirst).mockResolvedValue({ role: 'COACH' } as any)
    await expect(handler({ visibility: 'TEAM', teamId: 'team' })).resolves.toBeTruthy()
    expect(vi.mocked(prisma.trainingPlan.findFirst).mock.calls[0]![0]!.where).toEqual({
      id: 'plan',
      userId: { in: ['owner', 'athlete'] }
    })
    expect(vi.mocked(prisma.teamMember.findFirst).mock.calls[0]![0]!.where).toMatchObject({
      userId: 'owner'
    })
  })
  it('denies nonowners', async () => {
    plan = null
    await expect(handler({ visibility: 'TEAM', teamId: 'target' })).rejects.toMatchObject({
      statusCode: 404
    })
    expect(prisma.trainingPlan.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'plan', userId: { in: ['owner'] } } })
    )
    noWrites()
  })
  it('denies unauthenticated callers', async () => {
    vi.mocked(getServerSession).mockResolvedValue(null)
    await expect(handler({})).rejects.toMatchObject({ statusCode: 401 })
    noWrites()
  })
  it('ignores isFeatured for non-admin users and allows it for admins', async () => {
    await handler({ visibility: 'PUBLIC', isFeatured: true })
    expect(vi.mocked(prisma.trainingPlan.update).mock.calls[0]![0].data).not.toHaveProperty(
      'isFeatured'
    )

    vi.mocked(prisma.trainingPlan.update).mockClear()
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: 'owner', isAdmin: true, isCoaching: false }
    } as any)
    await handler({ visibility: 'PUBLIC', isFeatured: true })
    expect(vi.mocked(prisma.trainingPlan.update).mock.calls[0]![0].data).toMatchObject({
      isFeatured: true
    })
  })

  it('lets a coach edit the texts of an athlete plan, but not who sees it', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: 'owner', originalUserId: 'coach', isCoaching: true }
    } as any)

    await expect(handler({ ...metadata, visibility: 'PUBLIC' })).rejects.toMatchObject({
      statusCode: 403
    })
    noWrites()
    await expect(handler({ primarySport: 'Run' })).resolves.toMatchObject({ success: true })
  })
})
