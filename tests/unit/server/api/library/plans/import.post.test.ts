import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../../server/utils/session'
import { prisma } from '../../../../../../server/utils/db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'source-1')
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('../../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    teamMember: { findMany: vi.fn() },
    trainingPlan: { findFirst: vi.fn() },
    trainingPlanFolder: { findFirst: vi.fn() },
    $transaction: vi.fn()
  }
}))

const create = vi.fn(async (_args: any) => ({ id: 'copy-1', blocks: [] }))

const source = (visibility: string, accessState: string) => ({
  id: 'source-1',
  userId: 'author',
  teamId: visibility === 'TEAM' ? 'team-1' : null,
  visibility,
  accessState,
  goalId: 'goal-1',
  coachNotes: 'coach notes',
  athleteNotes: 'athlete notes',
  customInstructions: 'instructions',
  sampleWeeks: [],
  blocks: [
    {
      weeks: [
        {
          id: 'week-1',
          workouts: [
            {
              title: 'Intervals',
              createdFromSettingsSnapshot: { ftp: 250 },
              lastGenerationSettingsSnapshot: { ftp: 250 },
              lastGenerationContext: { note: 'context' }
            }
          ]
        }
      ]
    }
  ]
})

/** Stands in for the database: applies the `OR` visibility filter of the lookup. */
function store(plan: ReturnType<typeof source>) {
  vi.mocked(prisma.trainingPlan.findFirst).mockImplementation((async ({ where }: any) =>
    where.OR.some((rule: any) =>
      Object.entries(rule).every(([key, value]: [string, any]) =>
        value?.in ? value.in.includes((plan as any)[key]) : (plan as any)[key] === value
      )
    )
      ? plan
      : null) as any)
}

async function importAs(userId: string, teamIds: string[] = [], body: object = {}) {
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId } } as any)
  vi.mocked(prisma.teamMember.findMany).mockResolvedValue(
    teamIds.map((teamId) => ({ teamId })) as any
  )
  const { default: handler } =
    await import('../../../../../../server/api/library/plans/[id]/import.post')
  return (handler as any)({ body })
}

const copy = () => create.mock.calls[0]![0].data
const copiedWorkout = () => copy().blocks.create[0].weeks.create[0].workouts.create[0]

describe('POST /api/library/plans/[id]/import', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) =>
      callback({
        trainingPlan: { create },
        trainingPlanFolder: prisma.trainingPlanFolder,
        $queryRaw: vi.fn()
      })
    )
  })

  it('starts a copied workout without the original provider record', async () => {
    const plan = source('TEAM', 'PRIVATE')
    Object.assign(plan.blocks[0]!.weeks[0]!.workouts[0]!, {
      externalId: '123',
      rawJson: { id: 123 },
      syncStatus: 'SYNCED'
    })
    store(plan)
    await importAs('member', ['team-1'])
    expect(copiedWorkout().externalId).not.toBe('123')
    expect(copiedWorkout().rawJson).toBeUndefined()
    expect(copiedWorkout().syncStatus).toBe('LOCAL_ONLY')
  })

  it.each([0, 55])(
    'keeps only the entered load of %i for the first generated steps',
    async (tss) => {
      const plan = source('PUBLIC', 'FREE')
      Object.assign(plan.blocks[0]!.weeks[0]!.workouts[0]!, {
        tss,
        rawJson: { id: 123, coachWattsEnteredLoad: tss }
      })
      store(plan)
      await importAs('athlete')

      expect(copiedWorkout().rawJson).toEqual({ coachWattsEnteredLoad: tss })
    }
  )

  function expectNoPrivateData() {
    expect(copy().goalId).toBeUndefined()
    for (const key of [
      'createdFromSettingsSnapshot',
      'lastGenerationSettingsSnapshot',
      'lastGenerationContext'
    ]) {
      expect(copiedWorkout()).not.toHaveProperty(key)
    }
  }

  it.each([
    ['PUBLIC', 'RESTRICTED'],
    ['PUBLIC', 'FREE'],
    ['PRIVATE', 'PRIVATE']
  ])('answers the owner of a %s %s plan with alreadyOwned', async (visibility, accessState) => {
    store(source(visibility, accessState))

    await expect(importAs('author')).resolves.toEqual({
      imported: false,
      alreadyOwned: true,
      planId: 'source-1'
    })
    expect(create).not.toHaveBeenCalled()
  })

  it('gives an active team member a full copy of a team plan, notes included', async () => {
    store(source('TEAM', 'PRIVATE'))

    await expect(importAs('member', ['team-1'])).resolves.toMatchObject({ imported: true })
    expect(copiedWorkout().title).toBe('Intervals')
    expect(copy()).toMatchObject({
      coachNotes: 'coach notes',
      athleteNotes: 'athlete notes',
      customInstructions: 'instructions'
    })
    expectNoPrivateData()
  })

  it('answers 404 to someone outside the team', async () => {
    store(source('TEAM', 'PRIVATE'))

    await expect(importAs('stranger', ['team-2'])).rejects.toMatchObject({ statusCode: 404 })
    expect(create).not.toHaveBeenCalled()
  })

  it('copies a public FREE plan without the private notes', async () => {
    store(source('PUBLIC', 'FREE'))

    await expect(importAs('stranger')).resolves.toMatchObject({ imported: true })
    expect(copiedWorkout().title).toBe('Intervals')
    expect(copy()).toMatchObject({
      coachNotes: null,
      athleteNotes: null,
      customInstructions: null
    })
    expectNoPrivateData()
  })

  it.each(['RESTRICTED', 'PRIVATE'])(
    'refuses a public %s plan and creates nothing',
    async (accessState) => {
      store(source('PUBLIC', accessState))

      await expect(importAs('stranger')).rejects.toMatchObject({
        statusCode: 403,
        message: expect.stringContaining('share the full plan')
      })
      expect(create).not.toHaveBeenCalled()
    }
  )

  describe('destination folder', () => {
    const folderOwners: Record<string, string> = { mine: 'reader', theirs: 'author' }

    beforeEach(() => {
      store(source('PUBLIC', 'FREE'))
      vi.mocked(prisma.trainingPlanFolder.findFirst).mockImplementation((async ({ where }: any) =>
        folderOwners[where.id] && folderOwners[where.id] === where.userId
          ? { id: where.id }
          : null) as any)
    })

    it.each(['theirs', 'missing'])('refuses the folder "%s" and creates nothing', async (id) => {
      await expect(importAs('reader', [], { folderId: id })).rejects.toMatchObject({
        statusCode: 404,
        message: 'Folder not found'
      })
      expect(create).not.toHaveBeenCalled()
    })

    it.each([
      [{ folderId: 'mine' }, 'mine'],
      [{ folderId: null }, null],
      [{}, null]
    ])('accepts %j', async (body, folderId) => {
      await expect(importAs('reader', [], body)).resolves.toMatchObject({ imported: true })
      expect(copy().folderId).toBe(folderId)
    })
  })
})
