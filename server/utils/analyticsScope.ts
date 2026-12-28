import type { AnalyticsViewer } from './acting-as-athlete'
import { analyticsRepository } from './repositories/analyticsRepository'
import { coachingRepository } from './repositories/coachingRepository'
import { teamRepository } from './repositories/teamRepository'
import { prisma } from './db'
import type { Prisma, Workout } from '@prisma/client'

export interface AnalyticsScopeInput {
  target: 'self' | 'athlete' | 'athletes' | 'athlete_group' | 'team'
  targetId?: string
  targetIds?: string[]
}

async function hasAnalyticsAthleteAccess(
  viewer: AnalyticsViewer,
  athleteId: string,
  teamsCache?: { promise?: ReturnType<typeof teamRepository.getTeamsForUser> }
) {
  const userId = typeof viewer === 'string' ? viewer : viewer.id
  if (userId === athleteId) return true
  if (typeof viewer !== 'string') return false

  const isCoaching = await coachingRepository.checkRelationship(userId, athleteId)
  if (isCoaching) return true

  const teams = await (teamsCache
    ? (teamsCache.promise ??= teamRepository.getTeamsForUser(userId))
    : teamRepository.getTeamsForUser(userId))
  for (const team of teams) {
    const athleteInTeam = await teamRepository.checkTeamAccess(team.teamId, athleteId)
    if (!athleteInTeam) continue

    // Staff read the team's athletes, not each other.
    const isTeamAthlete = await teamRepository.checkTeamAccess(team.teamId, athleteId, ['ATHLETE'])
    if (
      isTeamAthlete &&
      (await teamRepository.checkTeamAccess(team.teamId, userId, ['OWNER', 'ADMIN', 'COACH']))
    ) {
      return true
    }

    // Sharing a team only exposes athletes who explicitly allow teammate access.
    const athlete = await prisma.user.findUnique({
      where: { id: athleteId },
      select: { teamVisibility: true }
    })
    if (athlete?.teamVisibility === 'TEAMMATES') return true
  }

  return false
}

/** The athletes among them whose data the viewer may read, checked at the same time. */
async function findReadableAthletes(viewer: AnalyticsViewer, athleteIds: string[]) {
  const teamsCache: { promise?: ReturnType<typeof teamRepository.getTeamsForUser> } = {}
  const checked = await Promise.all(
    [...new Set(athleteIds)].map(async (id) => ({
      id,
      isReadable: await hasAnalyticsAthleteAccess(viewer, id, teamsCache)
    }))
  )
  return new Set(checked.filter(({ isReadable }) => isReadable).map(({ id }) => id))
}

export async function assertAnalyticsScopeAccess(
  viewer: AnalyticsViewer,
  scope: AnalyticsScopeInput
) {
  if (scope.target === 'self') return

  if (scope.target === 'athlete' && scope.targetId) {
    const hasAccess = await hasAnalyticsAthleteAccess(viewer, scope.targetId)
    if (hasAccess) return

    throw createError({ statusCode: 403, statusMessage: 'You do not have access to this athlete' })
  }

  if (scope.target === 'athletes' && scope.targetIds?.length) {
    const readable = await findReadableAthletes(viewer, scope.targetIds)
    if (!scope.targetIds.every((id) => readable.has(id))) {
      throw createError({
        statusCode: 403,
        statusMessage: 'You do not have access to one or more selected athletes'
      })
    }

    return
  }

  if (typeof viewer !== 'string') {
    throw createError({
      statusCode: 403,
      statusMessage: 'This is not available while acting as an athlete'
    })
  }
  const userId = viewer

  if (scope.target === 'athlete_group' && scope.targetId) {
    const group = await (prisma as any).athleteGroup.findUnique({ where: { id: scope.targetId } })
    if (group?.teamId) {
      // The creator of a team group needs a current staff role like everyone else.
      const isStaff = await teamRepository.checkTeamAccess(group.teamId, userId, [
        'OWNER',
        'ADMIN',
        'COACH'
      ])
      if (isStaff) return
    } else if (group && group.coachId === userId) {
      return
    }

    throw createError({ statusCode: 403, statusMessage: 'You do not have access to this group' })
  }

  if (scope.target === 'team' && scope.targetId) {
    const isStaff = await teamRepository.checkTeamAccess(scope.targetId, userId, [
      'OWNER',
      'ADMIN',
      'COACH'
    ])
    if (!isStaff) {
      throw createError({
        statusCode: 403,
        statusMessage: 'Only team staff can query team-wide analytics'
      })
    }
  }
}

export async function resolveAnalyticsScopeUserIds(
  viewer: AnalyticsViewer,
  scope: AnalyticsScopeInput
) {
  await assertAnalyticsScopeAccess(viewer, scope)
  const userId = typeof viewer === 'string' ? viewer : viewer.id
  return analyticsRepository.resolveTargetUserIds(userId, scope)
}

export async function assertWorkoutComparisonAccess(viewer: AnalyticsViewer, workoutIds: string[]) {
  return assertWorkoutSelectionAccess(viewer, workoutIds, 2)
}

/**
 * Resolve the workouts of a saved selection that still exist and are still readable.
 * Unlike the assert variants this drops the others, since a selection can outlive them.
 */
export async function resolveAccessibleWorkoutIds(
  viewer: AnalyticsViewer,
  workoutIds: string[]
): Promise<string[]> {
  const requestedIds = Array.from(new Set(workoutIds.filter(Boolean)))
  if (requestedIds.length === 0) return []

  const workouts = await prisma.workout.findMany({
    where: { id: { in: requestedIds } },
    select: { id: true, userId: true, isDuplicate: true, duplicateOf: true }
  })

  const readable = await findReadableAthletes(
    viewer,
    workouts.map((workout) => workout.userId)
  )

  const byId = new Map(workouts.map((workout) => [workout.id, workout]))
  const resolvedIds = requestedIds.flatMap((id) => {
    const workout = byId.get(id)
    if (!workout || !readable.has(workout.userId)) return []
    return [workout.isDuplicate && workout.duplicateOf ? workout.duplicateOf : id]
  })

  return Array.from(new Set(resolvedIds))
}

export async function assertSingleWorkoutAccess(
  viewer: AnalyticsViewer,
  workoutId: string
): Promise<string> {
  const [resolvedWorkoutId] = await assertWorkoutSelectionAccess(viewer, [workoutId], 1)
  if (!resolvedWorkoutId) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Workout not found or access denied'
    })
  }
  return resolvedWorkoutId
}

export async function getAccessibleWorkout(
  viewer: AnalyticsViewer,
  workoutId: string
): Promise<Workout | null>
export async function getAccessibleWorkout(
  viewer: AnalyticsViewer,
  workoutId: string,
  options: { select: Prisma.WorkoutSelect }
): Promise<Prisma.WorkoutGetPayload<{ select: Prisma.WorkoutSelect }> | null>
export async function getAccessibleWorkout(
  viewer: AnalyticsViewer,
  workoutId: string,
  options: { include: Prisma.WorkoutInclude }
): Promise<Prisma.WorkoutGetPayload<{ include: Prisma.WorkoutInclude }> | null>
export async function getAccessibleWorkout(
  viewer: AnalyticsViewer,
  workoutId: string,
  options: {
    include?: Prisma.WorkoutInclude
    select?: Prisma.WorkoutSelect
  } = {}
) {
  const { resolvedIds, workouts } = await resolveAuthorizedWorkoutSelection(viewer, [workoutId], 1)
  const resolvedWorkoutId = resolvedIds[0]
  if (!resolvedWorkoutId) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Workout not found or access denied'
    })
  }

  const matched = workouts.find((entry) => entry.id === workoutId)
  let workoutRef: { id: string; userId: string } | null
  if (matched && resolvedWorkoutId === matched.id) {
    workoutRef = { id: matched.id, userId: matched.userId }
  } else {
    workoutRef = await prisma.workout.findUnique({
      where: { id: resolvedWorkoutId },
      select: { id: true, userId: true }
    })

    if (!workoutRef) {
      throw createError({
        statusCode: 404,
        statusMessage: 'Workout not found or access denied'
      })
    }

    if (matched && workoutRef.userId !== matched.userId) {
      const hasCanonicalAccess = await hasAnalyticsAthleteAccess(viewer, workoutRef.userId)
      if (!hasCanonicalAccess) {
        throw createError({
          statusCode: 403,
          statusMessage: 'You do not have access to one or more selected workouts'
        })
      }
    }
  }

  if (options.select) {
    return prisma.workout.findFirst({
      where: {
        id: workoutRef.id,
        userId: workoutRef.userId
      },
      select: options.select
    })
  }

  return prisma.workout.findFirst({
    where: {
      id: workoutRef.id,
      userId: workoutRef.userId
    },
    include: options.include
  })
}

async function assertWorkoutSelectionAccess(
  viewer: AnalyticsViewer,
  workoutIds: string[],
  minCount: number
) {
  const { resolvedIds } = await resolveAuthorizedWorkoutSelection(viewer, workoutIds, minCount)
  return resolvedIds
}

async function resolveAuthorizedWorkoutSelection(
  viewer: AnalyticsViewer,
  workoutIds: string[],
  minCount: number
) {
  const requestedIds = Array.from(new Set(workoutIds.filter(Boolean)))

  if (requestedIds.length < minCount) {
    throw createError({
      statusCode: 400,
      statusMessage:
        minCount === 1 ? 'Select a workout to analyze' : 'Select at least two workouts to compare'
    })
  }

  const workouts = await prisma.workout.findMany({
    where: { id: { in: requestedIds } },
    select: {
      id: true,
      userId: true,
      isDuplicate: true,
      duplicateOf: true
    }
  })

  if (workouts.length !== requestedIds.length) {
    throw createError({
      statusCode: 404,
      statusMessage: 'One or more workouts could not be found'
    })
  }

  const readable = await findReadableAthletes(
    viewer,
    workouts.map((workout) => workout.userId)
  )
  if (!workouts.every((workout) => readable.has(workout.userId))) {
    throw createError({
      statusCode: 403,
      statusMessage: 'You do not have access to one or more selected workouts'
    })
  }

  const canonicalIds = Array.from(
    new Set(
      workouts
        .filter((workout) => workout.isDuplicate && workout.duplicateOf)
        .map((workout) => workout.duplicateOf as string)
    )
  )

  const workoutsById = new Map(workouts.map((entry) => [entry.id, entry]))
  const resolvedIds = requestedIds.map((id) => {
    const workout = workoutsById.get(id)
    if (workout?.isDuplicate && workout.duplicateOf && canonicalIds.includes(workout.duplicateOf)) {
      return workout.duplicateOf
    }

    return id
  })

  return { resolvedIds, workouts }
}
