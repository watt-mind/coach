import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { coachingRepository } from '../../../../server/utils/repositories/coachingRepository'
import { teamRepository } from '../../../../server/utils/repositories/teamRepository'
import {
  assertAnalyticsScopeAccess,
  assertWorkoutComparisonAccess,
  getAccessibleWorkout,
  resolveAccessibleWorkoutIds
} from '../../../../server/utils/analyticsScope'

const { findMany, findUnique, findFirst, userFindUnique, groupFindUnique } = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  findFirst: vi.fn(),
  userFindUnique: vi.fn(),
  groupFindUnique: vi.fn()
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: userFindUnique },
    athleteGroup: { findUnique: groupFindUnique },
    workout: {
      findMany,
      findUnique,
      findFirst
    }
  }
}))

vi.mock('../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    checkRelationship: vi.fn()
  }
}))

vi.mock('../../../../server/utils/repositories/teamRepository', () => ({
  teamRepository: {
    getTeamsForUser: vi.fn().mockResolvedValue([]),
    checkTeamAccess: vi.fn().mockResolvedValue(false),
    checkGroupOwnership: vi.fn().mockResolvedValue(false)
  }
}))

describe('analyticsScope.getAccessibleWorkout', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('re-fetches the resolved workout with owner scope', async () => {
    const { getAccessibleWorkout } = await import('../../../../server/utils/analyticsScope')

    findMany.mockResolvedValue([
      {
        id: 'duplicate-workout',
        userId: 'athlete-1',
        isDuplicate: true,
        duplicateOf: 'canonical-workout'
      }
    ])
    findUnique.mockResolvedValue({
      id: 'canonical-workout',
      userId: 'athlete-1'
    })
    findFirst.mockResolvedValue({
      id: 'canonical-workout',
      userId: 'athlete-1',
      title: 'Scoped workout'
    })

    const result = await getAccessibleWorkout('athlete-1', 'duplicate-workout', {
      select: {
        id: true,
        userId: true,
        title: true
      }
    })

    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'canonical-workout' },
      select: { id: true, userId: true }
    })
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: 'canonical-workout',
        userId: 'athlete-1'
      },
      select: {
        id: true,
        userId: true,
        title: true
      }
    })
    expect(result).toEqual({
      id: 'canonical-workout',
      userId: 'athlete-1',
      title: 'Scoped workout'
    })
  })
})

describe('analytics athlete privacy across shared guards', () => {
  afterEach(() => vi.unstubAllGlobals())
  let memberships: Array<{ teamId: string; userId: string; role: string; status: string }>

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('createError', (options: object) => Object.assign(new Error(), options))
    memberships = [
      { teamId: 'team', userId: 'viewer', role: 'ATHLETE', status: 'ACTIVE' },
      { teamId: 'team', userId: 'private', role: 'ATHLETE', status: 'ACTIVE' }
    ]
    vi.mocked(coachingRepository.checkRelationship).mockResolvedValue(false)
    vi.mocked(teamRepository.getTeamsForUser).mockImplementation(
      async (userId) =>
        memberships.filter((m) => m.userId === userId && m.status === 'ACTIVE') as any
    )
    vi.mocked(teamRepository.checkTeamAccess).mockImplementation(async (teamId, userId, roles) =>
      memberships.some(
        (m) =>
          m.teamId === teamId &&
          m.userId === userId &&
          m.status === 'ACTIVE' &&
          (!roles?.length || roles.includes(m.role as any))
      )
    )
    userFindUnique.mockResolvedValue({ teamVisibility: 'COACHES_ONLY' })
    findMany.mockResolvedValue([
      { id: 'w1', userId: 'private', isDuplicate: false, duplicateOf: null },
      { id: 'w2', userId: 'private', isDuplicate: false, duplicateOf: null }
    ])
    findUnique.mockResolvedValue({ id: 'w1', userId: 'private' })
    findFirst.mockResolvedValue({ id: 'w1', userId: 'private' })
  })

  const paths = [
    [
      'single athlete',
      (viewer: string) =>
        assertAnalyticsScopeAccess(viewer, { target: 'athlete', targetId: 'private' })
    ],
    [
      'multiple athletes',
      (viewer: string) =>
        assertAnalyticsScopeAccess(viewer, { target: 'athletes', targetIds: [viewer, 'private'] })
    ],
    ['workout explorer', (viewer: string) => getAccessibleWorkout(viewer, 'w1')],
    ['workout comparison', (viewer: string) => assertWorkoutComparisonAccess(viewer, ['w1', 'w2'])]
  ] as const

  for (const [name, access] of paths) {
    describe(name, () => {
      beforeEach(() => {
        if (name === 'workout explorer')
          findMany.mockResolvedValue([
            { id: 'w1', userId: 'private', isDuplicate: false, duplicateOf: null }
          ])
      })

      it('rejects an ordinary teammate of a coach-only athlete', async () => {
        await expect(access('viewer')).rejects.toMatchObject({ statusCode: 403 })
        expect(findFirst).not.toHaveBeenCalled()
      })

      it('preserves self access', async () => {
        await access('private')
      })

      it('preserves active direct-coach access', async () => {
        vi.mocked(coachingRepository.checkRelationship).mockResolvedValue(true)
        await access('viewer')
      })

      it.each(['OWNER', 'ADMIN', 'COACH'])('preserves current %s access', async (role) => {
        memberships[0]!.role = role
        await access('viewer')
      })

      it.each(['OWNER', 'ADMIN', 'COACH'])('keeps staff out of the data of a %s', async (role) => {
        memberships[0]!.role = 'COACH'
        memberships[1]!.role = role
        await expect(access('viewer')).rejects.toMatchObject({ statusCode: 403 })
        expect(findFirst).not.toHaveBeenCalled()
      })

      it('preserves ordinary teammate access to a team-visible athlete', async () => {
        userFindUnique.mockResolvedValue({ teamVisibility: 'TEAMMATES' })
        await access('viewer')
      })

      it.each([0, 1])('rejects inactive membership %s even for staff', async (index) => {
        memberships[0]!.role = 'COACH'
        memberships[index]!.status = 'INACTIVE'
        await expect(access('viewer')).rejects.toMatchObject({ statusCode: 403 })
      })

      it('rejects a former coach with no active relationship', async () => {
        memberships = []
        await expect(access('viewer')).rejects.toMatchObject({ statusCode: 403 })
      })
    })
  }

  it('rejects missing or unset visibility for ordinary teammates', async () => {
    for (const user of [null, { teamVisibility: null }]) {
      userFindUnique.mockResolvedValue(user)
      await expect(
        assertAnalyticsScopeAccess('viewer', { target: 'athlete', targetId: 'private' })
      ).rejects.toMatchObject({ statusCode: 403 })
    }
  })

  it('preserves self scope', async () => {
    await assertAnalyticsScopeAccess('viewer', { target: 'self' })
    expect(coachingRepository.checkRelationship).not.toHaveBeenCalled()
  })
})

describe('analytics athlete group access', () => {
  const access = () =>
    assertAnalyticsScopeAccess('coach', { target: 'athlete_group', targetId: 'group' })

  /** The caller's membership of the team that the group belongs to, if there is one. */
  function givenGroup(teamId: string | null, coachId: string, role?: string) {
    groupFindUnique.mockResolvedValue({ id: 'group', teamId, coachId })
    vi.mocked(teamRepository.checkGroupOwnership).mockResolvedValue(coachId === 'coach')
    vi.mocked(teamRepository.checkTeamAccess).mockImplementation(
      async (_teamId, _userId, roles) => !!role && (!roles || roles.includes(role as any))
    )
  }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('createError', (options: object) => Object.assign(new Error(), options))
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['who left the team', undefined],
    ['who is now an athlete', 'ATHLETE']
  ])('rejects the creator of a team group %s', async (_name, role) => {
    givenGroup('team', 'coach', role)
    await expect(access()).rejects.toMatchObject({ statusCode: 403 })
  })

  it.each([
    ['the creator', 'coach'],
    ['other staff', 'someone-else']
  ])('lets %s with a current staff role read a team group', async (_name, coachId) => {
    givenGroup('team', coachId, 'COACH')
    await expect(access()).resolves.toBeUndefined()
  })

  it('lets only the owner read a private group', async () => {
    givenGroup(null, 'coach')
    await expect(access()).resolves.toBeUndefined()

    givenGroup(null, 'someone-else')
    await expect(access()).rejects.toMatchObject({ statusCode: 403 })
  })

  it('rejects a missing group', async () => {
    groupFindUnique.mockResolvedValue(null)
    await expect(access()).rejects.toMatchObject({ statusCode: 403 })
  })
})

describe('analyticsScope.resolveAccessibleWorkoutIds', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(coachingRepository.checkRelationship).mockResolvedValue(false)
    vi.mocked(teamRepository.getTeamsForUser).mockResolvedValue([])
  })

  it('keeps the order and drops missing and unreadable workouts', async () => {
    findMany.mockResolvedValue([
      { id: 'foreign', userId: 'other', isDuplicate: false, duplicateOf: null },
      { id: 'copy', userId: 'me', isDuplicate: true, duplicateOf: 'original' },
      { id: 'mine', userId: 'me', isDuplicate: false, duplicateOf: null }
    ])

    await expect(
      resolveAccessibleWorkoutIds('me', ['mine', 'deleted', 'foreign', 'copy', 'mine'])
    ).resolves.toEqual(['mine', 'original'])
  })

  it('accepts an empty selection', async () => {
    await expect(resolveAccessibleWorkoutIds('me', [])).resolves.toEqual([])
    expect(findMany).not.toHaveBeenCalled()
  })
})

describe('a coach acting as an athlete who coaches others', () => {
  const viewer = { id: 'athlete-1', ownDataOnly: true } as const

  it("reads the athlete's own data, but nobody else's", async () => {
    vi.mocked(coachingRepository.checkRelationship).mockResolvedValue(true)
    vi.mocked(teamRepository.checkTeamAccess).mockResolvedValue(true)

    await expect(assertAnalyticsScopeAccess(viewer, { target: 'self' })).resolves.toBeUndefined()
    await expect(
      assertAnalyticsScopeAccess(viewer, { target: 'athlete', targetId: 'athlete-1' })
    ).resolves.toBeUndefined()
    for (const scope of [
      { target: 'athlete', targetId: 'other' },
      { target: 'athletes', targetIds: ['athlete-1', 'other'] },
      { target: 'team', targetId: 'team-1' },
      { target: 'athlete_group', targetId: 'group-1' }
    ] as const) {
      await expect(assertAnalyticsScopeAccess(viewer, scope as any)).rejects.toMatchObject({
        statusCode: 403
      })
    }

    findMany.mockResolvedValue([
      { id: 'own', userId: 'athlete-1' },
      { id: 'foreign', userId: 'other' }
    ])
    await expect(resolveAccessibleWorkoutIds(viewer, ['own', 'foreign'])).resolves.toEqual(['own'])
  })
})

it('checks the athletes of a group at the same time, and refuses when one is not readable', async () => {
  vi.resetAllMocks()
  vi.stubGlobal('createError', (options: object) => Object.assign(new Error(), options))
  vi.mocked(teamRepository.getTeamsForUser).mockResolvedValue([])
  const targetIds = ['a', 'b', 'c']
  const answers: ((isCoaching: boolean) => void)[] = []
  vi.mocked(coachingRepository.checkRelationship).mockImplementation(
    () => new Promise((resolve) => answers.push(resolve))
  )

  const allowed = assertAnalyticsScopeAccess('coach', { target: 'athletes', targetIds })
  expect(answers).toHaveLength(3)
  answers.splice(0).forEach((answer) => answer(true))
  await expect(allowed).resolves.toBeUndefined()

  const refused = assertAnalyticsScopeAccess('coach', { target: 'athletes', targetIds })
  answers.splice(0).forEach((answer, index) => answer(index !== 1))
  await expect(refused).rejects.toMatchObject({ statusCode: 403 })
  vi.unstubAllGlobals()
})
