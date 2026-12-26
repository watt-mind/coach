import { afterAll, beforeEach, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { coachingRepository } from '../../server/utils/repositories/coachingRepository'

const users = ['coach', 'athlete', 'other-coach'].map((name) => `remove-coach-${name}`)
const [coach, athlete, otherCoach] = users as [string, string, string]

/**
 * `club`: the coach is staff; `other`: only another coach is; `course`: both are athletes;
 * `squad`: the coach is staff and put the athlete into a group, without a membership.
 */
beforeEach(async () => {
  await prisma.user.deleteMany({ where: { id: { in: users } } })
  await prisma.user.createMany({
    data: users.map((id) => ({ id, email: `${id}@example.com`, name: id }))
  })
  await prisma.coachingRelationship.create({ data: { coachId: coach, athleteId: athlete } })
  const roles = {
    club: { [coach]: 'COACH', [athlete]: 'ATHLETE' },
    other: { [athlete]: 'ATHLETE' },
    course: { [coach]: 'ATHLETE', [athlete]: 'ATHLETE' },
    squad: { [coach]: 'COACH' }
  } as const
  for (const [name, members] of Object.entries(roles)) {
    await prisma.team.create({
      data: {
        name,
        slug: `remove-coach-${name}`,
        ownerId: otherCoach,
        members: {
          create: [
            { userId: otherCoach, role: 'OWNER' },
            ...Object.entries(members).map(([userId, role]) => ({ userId, role }))
          ]
        },
        groups: {
          create: { name, coachId: otherCoach, members: { create: { athleteId: athlete } } }
        }
      }
    })
  }
})

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: users } } })
})

const teamsOfAthlete = async () => {
  const [members, groups] = await Promise.all([
    prisma.teamMember.findMany({ where: { userId: athlete }, select: { team: true } }),
    prisma.athleteGroupMember.findMany({ where: { athleteId: athlete }, select: { group: true } })
  ])
  return {
    members: members.map(({ team }) => team.name).sort(),
    groups: groups.map(({ group }) => group.name).sort()
  }
}

it('names the teams in which the coach keeps seeing the athlete', async () => {
  const [relationship] = await coachingRepository.getCoachesForAthlete(athlete)
  expect(relationship?.sharedTeams).toEqual([{ id: expect.any(String), name: 'club' }])
})

it('leaves only those teams, and only when asked to', async () => {
  await coachingRepository.removeRelationship(coach, athlete)
  const all = ['club', 'course', 'other']
  expect(await teamsOfAthlete()).toEqual({ members: all, groups: all })

  await prisma.coachingRelationship.create({ data: { coachId: coach, athleteId: athlete } })
  await coachingRepository.removeRelationship(coach, athlete, { leaveTeams: true })
  const rest = ['course', 'other']
  expect(await teamsOfAthlete()).toEqual({ members: rest, groups: rest })
})
