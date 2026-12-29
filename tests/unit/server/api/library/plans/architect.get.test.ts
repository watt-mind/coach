import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveWorkoutChartSportSettings } from '../../../../../../app/utils/workoutChartContext'

const { getServerSessionMock, findFirstMock, teamMemberFindManyMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  findFirstMock: vi.fn(),
  teamMemberFindManyMock: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'plan-1')
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    trainingPlan: { findFirst: findFirstMock, findUnique: findFirstMock },
    teamMember: { findMany: teamMemberFindManyMock }
  }
}))

describe('GET /api/library/plans/[id]/architect readability', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    teamMemberFindManyMock.mockResolvedValue([])
  })

  it('lets a coach read their own template while acting as an athlete', async () => {
    getServerSessionMock.mockResolvedValue({
      user: { id: 'athlete-1', originalUserId: 'coach-1', isCoaching: true }
    })
    findFirstMock.mockResolvedValue({
      id: 'plan-1',
      userId: 'coach-1',
      isTemplate: true,
      visibility: 'PRIVATE',
      accessState: 'PRIVATE',
      coachNotes: 'Coach private note',
      sampleWeeks: [],
      blocks: []
    })

    const { default: handler } =
      await import('../../../../../../server/api/library/plans/[id]/architect.get')
    const result = await handler({} as any)

    expect(result.id).toBe('plan-1')
    expect(result.coachNotes).toBe('Coach private note')
    expect(findFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'plan-1',
          OR: expect.arrayContaining([{ userId: { in: ['coach-1', 'athlete-1'] } }])
        })
      })
    )
  })

  it('allows active team members to read a TEAM template', async () => {
    getServerSessionMock.mockResolvedValue({ user: { id: 'member-1' } })
    teamMemberFindManyMock.mockResolvedValue([{ teamId: 'team-1' }])
    findFirstMock.mockResolvedValue({
      id: 'plan-1',
      userId: 'coach-9',
      isTemplate: true,
      visibility: 'TEAM',
      teamId: 'team-1',
      accessState: 'PRIVATE',
      sampleWeeks: [],
      blocks: [{ id: 'b1', weeks: [{ id: 'w1', workouts: [] }] }]
    })

    const { default: handler } =
      await import('../../../../../../server/api/library/plans/[id]/architect.get')
    const result = await handler({} as any)

    expect(result.blocks).toHaveLength(1)
  })

  it('strips author notes and non-sample weeks on a RESTRICTED PUBLIC template for non-owners', async () => {
    getServerSessionMock.mockResolvedValue({ user: { id: 'viewer-1' } })
    findFirstMock.mockResolvedValue({
      id: 'plan-1',
      userId: 'author-1',
      isTemplate: true,
      visibility: 'PUBLIC',
      accessState: 'RESTRICTED',
      coachNotes: 'private-note',
      athleteNotes: 'athlete-note',
      customInstructions: 'secret-instructions',
      folderId: 'folder-1',
      goalId: 'goal-1',
      sampleWeeks: [{ weekId: 'w1' }],
      blocks: [
        {
          id: 'b1',
          weeks: [
            {
              id: 'w1',
              weekNumber: 1,
              workouts: [{ id: 'wo1', title: 'Easy', userId: 'author-1', date: '1970-01-01' }]
            },
            { id: 'w2', weekNumber: 2, workouts: [] }
          ]
        }
      ]
    })

    const { default: handler } =
      await import('../../../../../../server/api/library/plans/[id]/architect.get')
    const result = await handler({} as any)

    expect(result.coachNotes).toBeNull()
    expect(result.athleteNotes).toBeNull()
    expect(result.customInstructions).toBeNull()
    expect(result.folderId).toBeNull()
    expect(result.goalId).toBeNull()
    expect(result.blocks[0].weeks.map((w: any) => w.id)).toEqual(['w1'])
    expect(result.blocks[0].weeks[0].workouts[0]).toMatchObject({ title: 'Easy' })
    expect(result.blocks[0].weeks[0].workouts[0]).not.toHaveProperty('userId')
  })

  it('gives the weekday a workout of an active plan was moved to (CW-1441)', async () => {
    getServerSessionMock.mockResolvedValue({ user: { id: 'athlete-1' } })
    const read = async (isTemplate: boolean) => {
      findFirstMock.mockResolvedValue({
        id: 'plan-1',
        userId: 'athlete-1',
        isTemplate,
        sampleWeeks: [],
        blocks: [
          {
            id: 'b1',
            weeks: [
              {
                id: 'w1',
                // A Wednesday
                workouts: [{ id: 'wo1', dayIndex: 0, weekIndex: 1, date: new Date('2027-01-06') }]
              }
            ]
          }
        ]
      })
      const { default: handler } =
        await import('../../../../../../server/api/library/plans/[id]/architect.get')
      return handler({} as any)
    }

    const active = await read(false)
    expect(active.blocks[0].weeks[0].workouts[0].dayIndex).toBe(2)
    expect(active.revision).toEqual(expect.any(String))
    expect((await read(true)).blocks[0].weeks[0].workouts[0].dayIndex).toBe(0)
  })

  it("sends what the charts of someone else's plan need, without the captured settings", async () => {
    getServerSessionMock.mockResolvedValue({ user: { id: 'viewer-1' } })
    const pace = { ranges: [{ min: 2, max: 3 }], thresholdMps: 4 }
    const structuredWorkout = {
      steps: [{ pace: { value: 3, units: 'm/s' } }],
      zoneProfileSnapshot: { pace }
    }
    findFirstMock.mockResolvedValue({
      id: 'plan-1',
      userId: 'author-1',
      isTemplate: true,
      visibility: 'PUBLIC',
      accessState: 'FREE',
      sampleWeeks: [],
      blocks: [
        {
          weeks: [{ id: 'w1', workouts: [{ id: 'wo1', type: 'Run', date: 0, structuredWorkout }] }]
        }
      ]
    })
    const { default: handler } =
      await import('../../../../../../server/api/library/plans/[id]/architect.get')
    const [shown] = (await handler({} as any)).blocks[0].weeks[0].workouts

    expect(shown.structuredWorkout).not.toHaveProperty('zoneProfileSnapshot')
    expect(resolveWorkoutChartSportSettings(shown)).toMatchObject({
      thresholdPace: 4,
      paceZones: pace.ranges
    })
  })
})

it('keeps the assigned weekday when only the week index is missing', async () => {
  getServerSessionMock.mockResolvedValue({ user: { id: 'author' } })
  teamMemberFindManyMock.mockResolvedValue([])
  const workouts = [{ id: 'ride', dayIndex: 0, weekIndex: null, date: new Date(0) }]
  findFirstMock.mockResolvedValue({
    userId: 'author',
    isTemplate: true,
    blocks: [{ id: 'b', weeks: [{ id: 'w', workouts }] }]
  })
  const { default: handler } =
    await import('../../../../../../server/api/library/plans/[id]/architect.get')
  const result = await handler({} as any)
  expect(result.blocks[0]!.weeks[0]!.workouts[0]).toMatchObject({ dayIndex: 0, weekIndex: 1 })
})
