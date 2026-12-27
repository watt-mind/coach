import { createError } from 'h3'
import { readinessPercent, type ReadinessOrigin } from '../../../shared/readiness'
import { WORKOUT_LOAD_SELECT } from '../../../shared/training-load'
import { Prisma } from '@prisma/client'
import { notEndedEventWhere } from '../event-schedule'
import { getUserLocalDate } from '../date'
import { prisma } from '../db'
import { countDueSessions, dueSessionWhere, PLANNED_SESSION_WHERE } from '../planned-sessions'
import { athleteMetricsService } from '../athleteMetricsService'
import { getReadinessScale, getReadinessScales } from '../readiness-scale'
import { applyMeasurementCorrections } from '../services/bodyMeasurementService'
import { sportSettingsRepository } from './sportSettingsRepository'
import {
  addDays,
  applySummaryDay,
  correctWellnessLoads,
  getCurrentFitnessSummary,
  loadRowsForUsers
} from '../training-stress'
import {
  generateInviteCode,
  isUniqueConstraintError,
  MAX_INVITE_CODE_RETRIES
} from '../invite-code'

const NOT_COMPLETED_WHERE: Prisma.PlannedWorkoutWhereInput = {
  OR: [{ completed: false }, { completed: null }]
}

function getReadinessScore(
  wellness:
    (ReadinessOrigin & { readiness?: number | null; recoveryScore?: number | null }) | undefined,
  readinessScale: string | null | undefined
) {
  const { readiness, recoveryScore } = wellness ?? {}
  if (typeof readiness === 'number' && Number.isFinite(readiness)) {
    const percent = readinessPercent(readiness, { ...wellness, readinessScale })
    return Math.max(0, Math.min(100, percent))
  }

  if (typeof recoveryScore === 'number' && Number.isFinite(recoveryScore)) {
    return Math.max(0, Math.min(100, recoveryScore))
  }

  return null
}

function getReadinessStatus(score: number | null) {
  if (score === null) return 'Unknown'
  if (score >= 80) return 'High'
  if (score >= 60) return 'Moderate'
  if (score >= 40) return 'Strained'
  return 'Low'
}

async function getCoachInviteWithCoachByCode(code: string) {
  const rows = await prisma.$queryRaw<
    Array<{
      id: string
      coachId: string
      email: string | null
      code: string
      status: string
      expiresAt: Date
      acceptedBy: string | null
      createdAt: Date
      updatedAt: Date
      coach_id: string
      coach_name: string | null
      coach_email: string
      coach_image: string | null
    }>
  >(Prisma.sql`
    SELECT
      invite."id",
      invite."coachId",
      invite."email",
      invite."code",
      invite."status",
      invite."expiresAt",
      invite."acceptedBy",
      invite."createdAt",
      invite."updatedAt",
      coach."id" AS coach_id,
      coach."name" AS coach_name,
      coach."email" AS coach_email,
      coach."image" AS coach_image
    FROM "CoachAthleteInvite" invite
    JOIN "User" coach ON coach."id" = invite."coachId"
    WHERE invite."code" = ${code}
    LIMIT 1
  `)

  const row = rows[0]
  if (!row) return null

  return {
    id: row.id,
    coachId: row.coachId,
    email: row.email,
    code: row.code,
    status: row.status,
    expiresAt: row.expiresAt,
    acceptedBy: row.acceptedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    coach: {
      id: row.coach_id,
      name: row.coach_name,
      email: row.coach_email,
      image: row.coach_image
    }
  }
}

/** Close the open requests of a pair whose connection was made or ended some other way. */
async function closePendingCoachingRequests(
  tx: Prisma.TransactionClient,
  coachId: string,
  athleteId: string,
  status: 'APPROVED' | 'CANCELLED'
) {
  await tx.coachingRequest.updateMany({
    where: { coachId, athleteId, status: 'PENDING' },
    data: { status, reviewedAt: new Date() }
  })
}

/**
 * Waits for a review in progress, so that a relationship it creates or reactivates is seen by
 * the caller. Take this lock before the relationship's own row, as a review does.
 */
async function lockPendingCoachingRequests(
  tx: Prisma.TransactionClient,
  coachId: string,
  athleteId: string
) {
  await tx.$queryRaw`
    SELECT "id" FROM "CoachingRequest"
    WHERE "coachId" = ${coachId} AND "athleteId" = ${athleteId} AND "status" = 'PENDING'
    ORDER BY "id"
    FOR UPDATE
  `
}

/** Connecting again after an access was ended takes a new request or code from the athlete. */
async function withdrawPendingConsent(
  tx: Prisma.TransactionClient,
  coachId: string,
  athleteId: string,
  connectedAt: Date
) {
  await closePendingCoachingRequests(tx, coachId, athleteId, 'CANCELLED')
  // Also a code from before they connected; a newer one may be meant for another coach.
  await tx.coachingInvite.updateMany({
    where: { athleteId, status: 'PENDING', createdAt: { lt: connectedAt } },
    data: { status: 'EXPIRED' }
  })
}

type RelationshipParty = 'coach' | 'athlete'

type AthleteDay = { today: Date; userId: { in: string[] } }

/** In two steps, because `distinct` would read the whole history of every athlete. */
async function getLatestWellness(days: AthleteDay[]) {
  const latest = await prisma.wellness.groupBy({
    by: ['userId'],
    where: { OR: days.map(({ userId, today }) => ({ userId, date: { lte: today } })) },
    _max: { date: true }
  })
  if (latest.length === 0) return []
  return prisma.wellness.findMany({
    where: { OR: latest.map(({ userId, _max }) => ({ userId, date: _max.date! })) },
    select: {
      userId: true,
      date: true,
      readiness: true,
      recoveryScore: true,
      lastSource: true,
      history: true
    }
  })
}

/** The advice for today, or yesterday's where there is none yet. */
function getCurrentRecommendations(days: AthleteDay[]) {
  return prisma.activityRecommendation.findMany({
    where: {
      status: 'COMPLETED',
      OR: days.map(({ userId, today }) => ({
        userId,
        date: { gte: addDays(today, -1), lte: today }
      }))
    },
    distinct: ['userId'],
    orderBy: [{ userId: 'asc' }, { date: 'desc' }, { createdAt: 'desc' }],
    select: { id: true, userId: true, date: true, recommendation: true }
  })
}

const ACTIVE_STAFF = {
  status: 'ACTIVE',
  role: { in: ['OWNER', 'ADMIN', 'COACH'] }
} satisfies Prisma.TeamMemberWhereInput

function adherenceWindow(today: Date) {
  return { gte: addDays(today, -6), lte: today }
}

export const coachingRepository = {
  // --- Relationship Management ---

  /** Who the coach has, without the figures of `getAthletesForCoach`. */
  async getAthleteNamesForCoach(coachId: string) {
    const relationships = await prisma.coachingRelationship.findMany({
      where: { coachId, status: 'ACTIVE' },
      select: { athlete: { select: { id: true, name: true, image: true } } }
    })
    return relationships.map(({ athlete }) => athlete)
  },

  /** The coach's athletes with the figures of their cards, optionally only some of them. */
  async getAthletesForCoach(coachId: string, onlyIds?: string[]) {
    const now = new Date()
    const relationships = await prisma.coachingRelationship.findMany({
      where: { coachId, status: 'ACTIVE', ...(onlyIds && { athleteId: { in: onlyIds } }) },
      include: {
        athlete: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
            timezone: true,
            currentFitnessScore: true,
            profileLastUpdated: true
          }
        }
      }
    })
    if (relationships.length === 0) return []

    const athleteIds = relationships.map(({ athlete }) => athlete.id)
    // At most three local dates, even for a roster spanning the date line.
    const byDay = new Map<number, string[]>()
    for (const { athlete } of relationships) {
      const day = getUserLocalDate(athlete.timezone || 'UTC', now).getTime()
      if (!byDay.has(day)) byDay.set(day, [])
      byDay.get(day)!.push(athlete.id)
    }
    const days = Array.from(byDay, ([day, ids]) => ({ today: new Date(day), userId: { in: ids } }))

    // One query each for all athletes: a coach can have many, and every page asks for this list.
    const [
      loadRows,
      plannedCounts,
      latestWellness,
      nextSessions,
      nextEvents,
      recommendations,
      readinessScales
    ] = await Promise.all([
      loadRowsForUsers(athleteIds, prisma),
      prisma.plannedWorkout.groupBy({
        by: ['userId', 'completed', 'date'],
        where: {
          ...PLANNED_SESSION_WHERE,
          OR: days.map(({ userId, today }) => ({ userId, date: adherenceWindow(today) }))
        },
        _count: { _all: true }
      }),
      getLatestWellness(days),
      prisma.plannedWorkout.findMany({
        where: {
          OR: days.map(({ userId, today }) => ({ userId, date: { gte: today } })),
          AND: [...PLANNED_SESSION_WHERE.AND, NOT_COMPLETED_WHERE],
          completionStatus: { not: 'SKIPPED' }
        },
        distinct: ['userId'],
        orderBy: [{ userId: 'asc' }, { date: 'asc' }],
        select: { id: true, userId: true, date: true, title: true, type: true, tss: true }
      }),
      prisma.event.findMany({
        where: {
          OR: days.map(({ userId, today }) => ({ userId, ...notEndedEventWhere(today) })),
          priority: 'A'
        },
        distinct: ['userId'],
        orderBy: [{ userId: 'asc' }, { date: 'asc' }],
        select: { id: true, userId: true, date: true, title: true }
      }),
      getCurrentRecommendations(days),
      getReadinessScales(athleteIds)
    ])

    const byAthlete = <T extends { userId: string }>(rows: T[]) =>
      new Map(rows.map((row) => [row.userId, row]))
    const wellnessOf = byAthlete(latestWellness)
    const sessionOf = byAthlete(nextSessions)
    const eventOf = byAthlete(nextEvents)
    const recommendationOf = byAthlete(recommendations)

    return Promise.all(
      relationships.map(async (rel) => {
        const { athlete } = rel
        const timezone = athlete.timezone || 'UTC'
        const rows = loadRows.get(athlete.id)!
        const athleteToday = getUserLocalDate(timezone, now)
        const thirtyDaysAgo = addDays(athleteToday, -30)
        const { plannedCount, completedCount, openTodayCount } = countDueSessions(
          plannedCounts.filter(({ userId }) => userId === athlete.id),
          athleteToday,
          adherenceWindow(athleteToday).gte
        )
        const latest = wellnessOf.get(athlete.id)
        const readinessScore = getReadinessScore(latest, readinessScales.get(athlete.id))

        const [wellnessHistory, performanceSummary] = await Promise.all([
          correctWellnessLoads(
            athlete.id,
            rows.wellness.filter(({ date }) => date >= thirtyDaysAgo && date <= athleteToday),
            { timezone, rows }
          ),
          getCurrentFitnessSummary(athlete.id, undefined, {
            adjustForTodayUncompletedPlannedTSS: true,
            timezone,
            rows
          })
        ])
        const listOf = <T>(row: T | undefined) => (row ? [row] : [])

        return {
          ...rel,
          athlete: {
            ...athlete,
            performanceSummary: {
              currentCTL: performanceSummary.ctl,
              currentATL: performanceSummary.atl,
              currentTSB: performanceSummary.tsb,
              formStatus: performanceSummary.formStatus.status,
              formColor: performanceSummary.formStatus.color,
              formDescription: performanceSummary.formStatus.description,
              lastUpdated: performanceSummary.lastUpdated
            },
            readinessSummary: {
              score: readinessScore,
              status: getReadinessStatus(readinessScore),
              date: latest?.date ?? null
            },
            recommendations: listOf(recommendationOf.get(athlete.id)),
            plannedWorkouts: listOf(sessionOf.get(athlete.id)),
            events: listOf(eventOf.get(athlete.id)),
            stats: {
              adherence7d:
                plannedCount > 0 ? Math.round((completedCount / plannedCount) * 100) : null,
              completedCount,
              plannedCount,
              openTodayCount,
              wellnessHistory: applySummaryDay(wellnessHistory, performanceSummary) // For sparkline
            }
          }
        }
      })
    )
  },

  async getEnrichedAthleteForCoach(coachId: string, athleteId: string) {
    const relationship = await (prisma as any).coachingRelationship.findFirst({
      where: {
        coachId,
        athleteId,
        status: 'ACTIVE'
      },
      include: {
        athlete: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
            timezone: true,
            currentFitnessScore: true,
            profileLastUpdated: true,
            wellness: {
              select: {
                id: true,
                date: true,
                ctl: true,
                atl: true,
                readiness: true,
                recoveryScore: true,
                sleepScore: true,
                hrv: true,
                restingHr: true,
                weight: true
              },
              orderBy: { date: 'desc' },
              take: 30
            },
            workouts: {
              where: {
                isDuplicate: false
              },
              orderBy: { date: 'desc' },
              take: 8,
              select: {
                id: true,
                date: true,
                title: true,
                type: true,
                durationSec: true,
                ...WORKOUT_LOAD_SELECT,
                overallScore: true,
                plannedWorkoutId: true
              }
            }
          }
        }
      }
    })

    if (!relationship) return null

    const athlete = relationship.athlete
    const athleteIdStr = athlete.id
    const today = getUserLocalDate(athlete.timezone || 'UTC')
    const days = [{ today, userId: { in: [athleteIdStr] } }]
    const athleteWellness = await applyMeasurementCorrections<(typeof athlete.wellness)[number]>(
      athleteIdStr,
      athlete.wellness.filter(({ date }: { date: Date }) => date <= today)
    )
    const latestWellness = athleteWellness[0] ?? null
    const nonTemplateWhere = {
      NOT: {
        trainingWeek: {
          block: {
            plan: {
              isTemplate: true
            }
          }
        }
      }
    }

    // Add stats similar to the dashboard card
    const [
      plannedWorkouts,
      events,
      completedPlanned,
      recentPlanned,
      overduePlanned,
      performanceSummary,
      wellness,
      zones,
      defaultSport,
      recommendations,
      [latestReadiness],
      readinessScale,
      openTodayCount
    ] = await Promise.all([
      prisma.plannedWorkout.findMany({
        where: {
          userId: athleteIdStr,
          date: { gte: today },
          AND: [...PLANNED_SESSION_WHERE.AND, NOT_COMPLETED_WHERE],
          completionStatus: { not: 'SKIPPED' }
        },
        orderBy: { date: 'asc' },
        take: 5
      }),
      prisma.event.findMany({
        where: { userId: athleteIdStr, ...notEndedEventWhere(today) },
        orderBy: { date: 'asc' },
        take: 3
      }),
      prisma.plannedWorkout.count({
        where: {
          userId: athleteIdStr,
          date: adherenceWindow(today),
          ...PLANNED_SESSION_WHERE,
          ...nonTemplateWhere,
          completed: true
        }
      }),
      prisma.plannedWorkout.count({
        where: {
          userId: athleteIdStr,
          date: adherenceWindow(today),
          ...dueSessionWhere(today),
          ...PLANNED_SESSION_WHERE,
          ...nonTemplateWhere
        }
      }),
      prisma.plannedWorkout.count({
        where: {
          userId: athleteIdStr,
          date: { lt: today },
          ...nonTemplateWhere,
          AND: [...PLANNED_SESSION_WHERE.AND, NOT_COMPLETED_WHERE],
          completionStatus: { not: 'SKIPPED' }
        }
      }),
      getCurrentFitnessSummary(athleteIdStr, undefined, {
        adjustForTodayUncompletedPlannedTSS: true
      }),
      correctWellnessLoads(athleteIdStr, athleteWellness),
      athleteMetricsService.getCurrentZones(athleteIdStr),
      sportSettingsRepository.getDefault(athleteIdStr),
      getCurrentRecommendations(days),
      getLatestWellness(days),
      getReadinessScale(athleteIdStr),
      prisma.plannedWorkout.count({
        where: {
          userId: athleteIdStr,
          date: today,
          AND: [...PLANNED_SESSION_WHERE.AND, NOT_COMPLETED_WHERE],
          ...nonTemplateWhere
        }
      })
    ])

    const readinessScore = getReadinessScore(latestReadiness, readinessScale)

    return {
      ...athlete,
      plannedWorkouts,
      events,
      recommendations,
      wellness: applySummaryDay(wellness, performanceSummary),
      performanceSummary: {
        currentCTL: performanceSummary.ctl,
        currentATL: performanceSummary.atl,
        currentTSB: performanceSummary.tsb,
        formStatus: performanceSummary.formStatus.status,
        formColor: performanceSummary.formStatus.color,
        formDescription: performanceSummary.formStatus.description,
        lastUpdated: performanceSummary.lastUpdated
      },
      readinessSummary: {
        score: readinessScore,
        status: getReadinessStatus(readinessScore),
        date: latestWellness?.date ?? null,
        sleepScore: latestWellness?.sleepScore ?? null,
        hrv: latestWellness?.hrv ?? null,
        restingHr: latestWellness?.restingHr ?? null,
        weight: latestWellness?.weight ?? null
      },
      zones,
      zoneSummary: {
        ftp: defaultSport?.ftp ?? null,
        lthr: defaultSport?.lthr ?? null,
        maxHr: defaultSport?.maxHr ?? null
      },
      stats: {
        adherence7d:
          recentPlanned > 0 ? Math.round((completedPlanned / recentPlanned) * 100) : null,
        completedCount: completedPlanned,
        plannedCount: recentPlanned,
        openTodayCount,
        overduePlannedCount: overduePlanned
      }
    }
  },

  /** `sharedTeams`: teams in which the coach reads the athlete's training as staff. */
  async getCoachesForAthlete(athleteId: string) {
    const relationships = await prisma.coachingRelationship.findMany({
      where: { athleteId, status: 'ACTIVE' },
      include: {
        coach: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true
          }
        }
      }
    })
    if (relationships.length === 0) return []

    const teams = await prisma.team.findMany({
      where: { members: { some: { userId: athleteId, status: 'ACTIVE', role: 'ATHLETE' } } },
      select: {
        id: true,
        name: true,
        members: {
          where: { userId: { in: relationships.map(({ coachId }) => coachId) }, ...ACTIVE_STAFF },
          select: { userId: true }
        }
      }
    })
    return relationships.map((relationship) => ({
      ...relationship,
      sharedTeams: teams
        .filter((team) => team.members.some(({ userId }) => userId === relationship.coachId))
        .map(({ id, name }) => ({ id, name }))
    }))
  },

  async checkRelationship(coachId: string, athleteId: string) {
    const relationship = await (prisma as any).coachingRelationship.findFirst({
      where: {
        coachId,
        athleteId,
        status: 'ACTIVE'
      }
    })
    return !!relationship
  },

  /** `leaveTeams`: the athlete also leaves the teams in which this coach is staff. */
  async removeRelationship(coachId: string, athleteId: string, { leaveTeams = false } = {}) {
    return await prisma.$transaction(async (tx) => {
      await lockPendingCoachingRequests(tx, coachId, athleteId)

      const relationship = await tx.coachingRelationship.findUnique({
        where: { coachId_athleteId: { coachId, athleteId } },
        select: { createdAt: true }
      })

      const removed = await (tx as any).coachingRelationship.deleteMany({
        where: {
          coachId,
          athleteId
        }
      })

      if (removed.count > 0) {
        await (tx as any).athleteGroupMember.deleteMany({
          where: {
            athleteId,
            group: { coachId, teamId: null }
          }
        })
        await withdrawPendingConsent(tx, coachId, athleteId, relationship?.createdAt ?? new Date())
      }
      if (removed.count > 0) {
        const team = { members: { some: { userId: coachId, ...ACTIVE_STAFF } } }
        const asAthlete = { members: { some: { userId: athleteId, role: 'ATHLETE' as const } } }
        // Coaches can put their athletes into groups of teams that these never joined.
        const notJoined = { members: { none: { userId: athleteId } } }
        await tx.athleteGroupMember.deleteMany({
          where: {
            athleteId,
            group: {
              team: { AND: [team, { OR: leaveTeams ? [notJoined, asAthlete] : [notJoined] }] }
            }
          }
        })
        if (leaveTeams) {
          await tx.teamMember.deleteMany({ where: { userId: athleteId, role: 'ATHLETE', team } })
        }
      }

      return removed
    })
  },

  /**
   * Suspend or reactivate a relationship for one of its parties. `permissions.suspendedBy` lists
   * who suspended it; each party can only take back their own suspension, and access returns
   * when none is left. Returns null when the pair has no relationship.
   */
  async setRelationshipStatus(
    coachId: string,
    athleteId: string,
    party: RelationshipParty,
    status: 'ACTIVE' | 'SUSPENDED'
  ): Promise<{ allowed: boolean; status: string } | null> {
    return await prisma.$transaction(async (tx) => {
      await lockPendingCoachingRequests(tx, coachId, athleteId)
      await tx.$queryRaw`
        SELECT "id" FROM "CoachingRelationship"
        WHERE "coachId" = ${coachId} AND "athleteId" = ${athleteId}
        FOR UPDATE
      `
      const relationship = await tx.coachingRelationship.findUnique({
        where: { coachId_athleteId: { coachId, athleteId } }
      })
      if (!relationship) return null
      if (relationship.status === status && status === 'ACTIVE') return { allowed: true, status }

      const permissions = (relationship.permissions ?? {}) as Prisma.JsonObject
      // A list left on an active relationship is from before it was connected again.
      const suspendedBy =
        relationship.status === 'SUSPENDED' && Array.isArray(permissions.suspendedBy)
          ? permissions.suspendedBy
          : []

      if (status === 'ACTIVE' && !suspendedBy.includes(party)) {
        return { allowed: false, status: relationship.status }
      }

      const others = suspendedBy.filter((item) => item !== party)
      const remaining = status === 'SUSPENDED' ? [...others, party] : others
      const updated = await tx.coachingRelationship.update({
        where: { id: relationship.id },
        data: {
          status: remaining.length > 0 ? 'SUSPENDED' : 'ACTIVE',
          permissions: { ...permissions, suspendedBy: remaining }
        }
      })
      if (status === 'SUSPENDED' && party === 'athlete') {
        await withdrawPendingConsent(tx, coachId, athleteId, relationship.createdAt)
      }
      return { allowed: true, status: updated.status }
    })
  },

  // --- Invitation Management ---

  async getPendingAthleteInvitesForCoach(coachId: string) {
    const rows = await prisma.$queryRaw<
      Array<{
        id: string
        coachId: string
        email: string | null
        code: string
        status: string
        expiresAt: Date
        acceptedBy: string | null
        createdAt: Date
        updatedAt: Date
        coach_id: string
        coach_name: string | null
        coach_email: string
        coach_image: string | null
        coach_slug: string | null
      }>
    >(Prisma.sql`
      SELECT
        invite."id",
        invite."coachId",
        invite."email",
        invite."code",
        invite."status",
        invite."expiresAt",
        invite."acceptedBy",
        invite."createdAt",
        invite."updatedAt",
        coach."id" AS coach_id,
        coach."name" AS coach_name,
        coach."email" AS coach_email,
        coach."image" AS coach_image,
        coach."coachProfileSlug" AS coach_slug
      FROM "CoachAthleteInvite" invite
      JOIN "User" coach ON coach."id" = invite."coachId"
      WHERE invite."coachId" = ${coachId}
        AND invite."status" = 'PENDING'
        AND invite."expiresAt" > NOW()
      ORDER BY invite."createdAt" DESC
    `)

    return rows.map((row) => ({
      id: row.id,
      coachId: row.coachId,
      email: row.email,
      code: row.code,
      status: row.status,
      expiresAt: row.expiresAt,
      acceptedBy: row.acceptedBy,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      coach: {
        id: row.coach_id,
        name: row.coach_name,
        email: row.coach_email,
        image: row.coach_image
      },
      coachProfileSlug: row.coach_slug
    }))
  },

  async getPendingCoachingRequestsForCoach(coachId: string) {
    return await (prisma as any).coachingRequest.findMany({
      where: {
        coachId,
        status: 'PENDING'
      },
      include: {
        athlete: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
            coaches: {
              where: { status: 'ACTIVE' },
              include: {
                coach: {
                  select: {
                    id: true,
                    name: true,
                    email: true
                  }
                }
              }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    })
  },

  async createCoachingRequestForAthlete(input: {
    coachId: string
    athleteId: string
    answers: any[]
    /** Without it a request that is still waiting is kept, and this one is refused. */
    replacePending?: boolean
    athleteSnapshot?: Record<string, any> | null
  }) {
    const { coachId, athleteId, answers, replacePending, athleteSnapshot } = input

    if (coachId === athleteId) {
      throw new Error('You cannot request coaching from yourself')
    }

    const [coach, athlete] = await Promise.all([
      (prisma as any).user.findUnique({
        where: { id: coachId },
        select: { id: true }
      }),
      (prisma as any).user.findUnique({
        where: { id: athleteId },
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
          coaches: {
            where: { status: 'ACTIVE' },
            include: {
              coach: {
                select: { id: true, name: true, email: true }
              }
            }
          }
        }
      })
    ])

    if (!coach) {
      throw new Error('Coach account not found')
    }

    if (!athlete) {
      throw new Error('Athlete account not found')
    }

    const alreadyConnected = athlete.coaches.some((rel: any) => rel.coach?.id === coachId)
    if (alreadyConnected) {
      throw new Error('You are already connected with this coach')
    }

    const existingPending = await (prisma as any).coachingRequest.findFirst({
      where: {
        coachId,
        athleteId,
        status: 'PENDING'
      }
    })
    if (existingPending && !replacePending) {
      throw new Error('You already have a pending request with this coach')
    }

    const activeCoaches = athlete.coaches.map((rel: any) => ({
      id: rel.coach.id,
      name: rel.coach.name,
      email: rel.coach.email
    }))
    const resolvedSnapshot = {
      name: athlete.name,
      email: athlete.email,
      image: athlete.image,
      ...(athleteSnapshot || {}),
      activeCoaches: Array.isArray(athleteSnapshot?.activeCoaches)
        ? athleteSnapshot.activeCoaches
        : activeCoaches
    }

    if (existingPending) {
      return await (prisma as any).coachingRequest.update({
        where: { id: existingPending.id },
        data: {
          answers,
          athleteSnapshot: resolvedSnapshot
        }
      })
    }

    return await (prisma as any).coachingRequest.create({
      data: {
        coachId,
        athleteId,
        status: 'PENDING',
        source: 'coachStartPage',
        answers,
        athleteSnapshot: resolvedSnapshot
      }
    })
  },

  async approveCoachingRequest(coachId: string, requestId: string) {
    return await prisma.$transaction(async (tx) => {
      const updatedRequest = await (tx as any).coachingRequest.updateMany({
        where: {
          id: requestId,
          coachId,
          status: 'PENDING'
        },
        data: {
          status: 'APPROVED',
          reviewedAt: new Date()
        }
      })

      if (updatedRequest.count === 0) {
        throw new Error('Request not found')
      }

      const request = await (tx as any).coachingRequest.findFirst({
        where: { id: requestId, coachId }
      })

      if (!request) {
        throw new Error('Request not found')
      }

      const relationship = await (tx as any).coachingRelationship.upsert({
        where: {
          coachId_athleteId: {
            coachId,
            athleteId: request.athleteId
          }
        },
        update: {
          status: 'ACTIVE'
        },
        create: {
          coachId,
          athleteId: request.athleteId,
          status: 'ACTIVE'
        }
      })

      return {
        relationship,
        request
      }
    })
  },

  async declineCoachingRequest(coachId: string, requestId: string) {
    // Conditional on PENDING, so a decline never replaces an approval.
    const [declined] = await prisma.coachingRequest.updateManyAndReturn({
      where: { id: requestId, coachId, status: 'PENDING' },
      data: {
        status: 'DECLINED',
        reviewedAt: new Date()
      }
    })
    if (declined) return declined

    const reviewed = await prisma.coachingRequest.findFirst({
      where: { id: requestId, coachId },
      select: { id: true }
    })
    throw new Error(reviewed ? 'Request already reviewed' : 'Request not found')
  },

  async getActivePublicAthleteInviteForCoach(coachId: string) {
    const rows = await prisma.$queryRaw<
      Array<{
        id: string
        code: string
        expiresAt: Date
        coach_slug: string | null
      }>
    >(Prisma.sql`
      SELECT
        invite."id",
        invite."code",
        invite."expiresAt",
        coach."coachProfileSlug" AS coach_slug
      FROM "CoachAthleteInvite" invite
      JOIN "User" coach ON coach."id" = invite."coachId"
      WHERE invite."coachId" = ${coachId}
        AND invite."email" IS NULL
        AND invite."status" = 'PENDING'
        AND invite."expiresAt" > NOW()
      ORDER BY invite."createdAt" DESC
      LIMIT 1
    `)

    const invite = rows[0]
    if (!invite) return null

    return {
      id: invite.id,
      code: invite.code,
      expiresAt: invite.expiresAt,
      coachProfileSlug: invite.coach_slug
    }
  },

  async createAthleteInviteForCoach(coachId: string, email?: string | null) {
    const normalizedEmail = email?.trim().toLowerCase() || null
    const coach = await (prisma as any).user.findUnique({
      where: { id: coachId },
      select: { email: true, name: true, image: true }
    })

    if (!coach) {
      throw createError({ statusCode: 404, message: 'Coach account not found' })
    }

    if (normalizedEmail && coach.email.toLowerCase() === normalizedEmail) {
      throw createError({ statusCode: 400, message: 'You cannot invite your own email address' })
    }

    const existingRelationship = normalizedEmail
      ? await (prisma as any).coachingRelationship.findFirst({
          where: {
            coachId,
            status: 'ACTIVE',
            athlete: {
              email: normalizedEmail
            }
          }
        })
      : null

    if (existingRelationship) {
      throw createError({ statusCode: 409, message: 'This athlete is already connected to you' })
    }

    if (normalizedEmail) {
      await prisma.$executeRaw(
        Prisma.sql`
          UPDATE "CoachAthleteInvite"
          SET "status" = 'EXPIRED', "updatedAt" = NOW()
          WHERE "coachId" = ${coachId}
            AND "email" = ${normalizedEmail}
            AND "status" = 'PENDING'
        `
      )
    } else {
      await prisma.$executeRaw(
        Prisma.sql`
          UPDATE "CoachAthleteInvite"
          SET "status" = 'EXPIRED', "updatedAt" = NOW()
          WHERE "coachId" = ${coachId}
            AND "email" IS NULL
            AND "status" = 'PENDING'
        `
      )
    }

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    let rows: Array<{
      id: string
      coachId: string
      email: string | null
      code: string
      status: string
      expiresAt: Date
      acceptedBy: string | null
      createdAt: Date
      updatedAt: Date
    }> = []

    for (let attempt = 0; attempt < MAX_INVITE_CODE_RETRIES; attempt++) {
      const code = generateInviteCode()

      try {
        rows = await prisma.$queryRaw<
          Array<{
            id: string
            coachId: string
            email: string | null
            code: string
            status: string
            expiresAt: Date
            acceptedBy: string | null
            createdAt: Date
            updatedAt: Date
          }>
        >(Prisma.sql`
          INSERT INTO "CoachAthleteInvite" (
            "id",
            "coachId",
            "email",
            "code",
            "status",
            "expiresAt",
            "createdAt",
            "updatedAt"
          )
          VALUES (
            gen_random_uuid()::text,
            ${coachId},
            ${normalizedEmail},
            ${code},
            'PENDING',
            ${expiresAt},
            NOW(),
            NOW()
          )
          RETURNING "id", "coachId", "email", "code", "status", "expiresAt", "acceptedBy", "createdAt", "updatedAt"
        `)
        break
      } catch (error) {
        if (isUniqueConstraintError(error) && attempt < MAX_INVITE_CODE_RETRIES - 1) {
          continue
        }
        throw error
      }
    }

    if (!rows[0]) {
      throw new Error('Failed to generate invite code')
    }

    return {
      ...rows[0],
      coach: {
        id: coachId,
        name: coach.name ?? null,
        email: coach.email,
        image: coach.image ?? null
      }
    }
  },

  async revokeAthleteInviteForCoach(coachId: string, inviteId: string) {
    const result = await prisma.$executeRaw(
      Prisma.sql`
        UPDATE "CoachAthleteInvite"
        SET "status" = 'REVOKED', "updatedAt" = NOW()
        WHERE "id" = ${inviteId}
          AND "coachId" = ${coachId}
          AND "status" = 'PENDING'
      `
    )

    if (result === 0) {
      throw new Error('Invite not found')
    }

    return result
  },

  async createInvite(athleteId: string) {
    // Expire any old pending invites for this athlete
    await (prisma as any).coachingInvite.updateMany({
      where: { athleteId, status: 'PENDING' },
      data: { status: 'EXPIRED' }
    })

    for (let attempt = 0; attempt < MAX_INVITE_CODE_RETRIES; attempt++) {
      try {
        return await (prisma as any).coachingInvite.create({
          data: {
            athleteId,
            code: generateInviteCode(),
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
            status: 'PENDING'
          }
        })
      } catch (error) {
        if (isUniqueConstraintError(error) && attempt < MAX_INVITE_CODE_RETRIES - 1) {
          continue
        }
        throw error
      }
    }

    throw new Error('Failed to generate invite code')
  },

  async getActiveInvite(athleteId: string) {
    return (prisma as any).coachingInvite.findFirst({
      where: {
        athleteId,
        status: 'PENDING',
        expiresAt: { gt: new Date() }
      }
    })
  },

  async getCoachAthleteInviteByCode(code: string) {
    return await getCoachInviteWithCoachByCode(code)
  },

  async acceptAthleteInviteForCoach(athleteId: string, code: string) {
    const invite = await getCoachInviteWithCoachByCode(code)

    if (!invite || invite.status !== 'PENDING' || invite.expiresAt < new Date()) {
      throw new Error('Invalid or expired invite code')
    }

    const athlete = await (prisma as any).user.findUnique({
      where: { id: athleteId },
      select: { id: true, email: true }
    })

    if (!athlete) {
      throw new Error('Athlete account not found')
    }

    if (invite.coachId === athleteId) {
      throw new Error('You cannot invite yourself')
    }

    if (invite.email && athlete.email.toLowerCase() !== invite.email) {
      throw new Error('This invite is restricted to another email address')
    }

    return await prisma.$transaction(async (tx) => {
      // Claim the invite atomically inside the transaction before creating the relationship.
      const claimed = invite.email
        ? await tx.$executeRaw(
            Prisma.sql`
              UPDATE "CoachAthleteInvite"
              SET "status" = 'ACCEPTED',
                  "acceptedBy" = ${athleteId},
                  "updatedAt" = NOW()
              WHERE "id" = ${invite.id}
                AND "status" = 'PENDING'
                AND "expiresAt" > NOW()
            `
          )
        : await tx.$executeRaw(
            Prisma.sql`
              UPDATE "CoachAthleteInvite"
              SET "updatedAt" = NOW()
              WHERE "id" = ${invite.id}
                AND "status" = 'PENDING'
                AND "expiresAt" > NOW()
            `
          )

      if (claimed === 0) {
        throw new Error('Invalid or expired invite code')
      }

      await closePendingCoachingRequests(tx, invite.coachId, athleteId, 'APPROVED')

      const relationship = await (tx as any).coachingRelationship.upsert({
        where: {
          coachId_athleteId: {
            coachId: invite.coachId,
            athleteId
          }
        },
        update: { status: 'ACTIVE' },
        create: {
          coachId: invite.coachId,
          athleteId,
          status: 'ACTIVE'
        }
      })

      return relationship
    })
  },

  async connectAthleteWithCode(coachId: string, code: string) {
    const invite = await (prisma as any).coachingInvite.findUnique({
      where: { code }
    })

    if (!invite || invite.status !== 'PENDING' || invite.expiresAt < new Date()) {
      throw new Error('Invalid or expired invite code')
    }

    if (invite.athleteId === coachId) {
      throw new Error('You cannot coach yourself')
    }

    // Mark the invite as used and create the relationship
    return await prisma.$transaction(async (tx) => {
      // Another coach may have redeemed it since it was read; only one claim can succeed.
      const claimed = await (tx as any).coachingInvite.updateMany({
        where: { id: invite.id, status: 'PENDING', expiresAt: { gt: new Date() } },
        data: { status: 'ACCEPTED', usedBy: coachId }
      })
      if (claimed.count === 0) {
        throw new Error('Invalid or expired invite code')
      }

      await closePendingCoachingRequests(tx, coachId, invite.athleteId, 'APPROVED')

      const relationship = await (tx as any).coachingRelationship.upsert({
        where: {
          coachId_athleteId: {
            coachId,
            athleteId: invite.athleteId
          }
        },
        update: { status: 'ACTIVE' },
        create: {
          coachId,
          athleteId: invite.athleteId,
          status: 'ACTIVE'
        }
      })

      return relationship
    })
  }
}
