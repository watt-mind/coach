import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getCalendarDataForUser } from '../../server/utils/calendar-data'
import { prisma } from '../../server/utils/db'
import { plannedWorkoutRepository } from '../../server/utils/repositories/plannedWorkoutRepository'
import { containsText } from '../../shared/text-filter'

vi.mock('../../server/utils/session', () => ({ getServerSession: vi.fn() }))
vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)

const userId = 'planned-text-and-templates'
const from = new Date('1970-01-01T00:00:00Z')
const to = new Date('1970-01-31T00:00:00Z')

describe('planned workouts by title and day (CW-1515)', () => {
  const clean = () => prisma.user.deleteMany({ where: { id: userId } })

  beforeAll(async () => {
    await clean()
    await prisma.user.create({ data: { id: userId, email: `${userId}@example.com` } })
    const plan = await prisma.trainingPlan.create({
      data: {
        userId,
        isTemplate: true,
        blocks: {
          create: {
            order: 1,
            name: 'Base',
            type: 'BASE',
            primaryFocus: 'BASE',
            startDate: from,
            durationWeeks: 1,
            weeks: {
              create: {
                weekNumber: 1,
                startDate: from,
                endDate: from,
                volumeTargetMinutes: 0,
                tssTarget: 0
              }
            }
          }
        }
      },
      include: { blocks: { include: { weeks: true } } }
    })
    const add = (title: string, trainingWeekId?: string) =>
      prisma.plannedWorkout.create({
        data: {
          userId,
          externalId: title,
          title,
          date: new Date('1970-01-03T00:00:00Z'),
          trainingWeekId
        }
      })
    for (const title of ['Run_A', 'RunXA', '100% FTP', 'back\\slash']) await add(title)
    await add('Template', plan.blocks[0]!.weeks[0]!.id)
  })

  afterAll(async () => {
    await clean()
    await prisma.$disconnect()
  })

  it.each([
    ['run_a', ['Run_A']],
    ['%', ['100% FTP']],
    ['k\\s', ['back\\slash']],
    ['run', ['RunXA', 'Run_A']]
  ])('finds %s as it is written', async (text, titles) => {
    const { buildPlannedWorkoutBaseWhere } =
      await import('../../server/api/workouts/planned/bulk-delete.post')
    for (const where of [
      { userId, title: containsText(text) },
      buildPlannedWorkoutBaseWhere(userId, from, to, text)
    ]) {
      const rows = await prisma.plannedWorkout.findMany({ where })
      expect(rows.map(({ title }) => title).sort()).toEqual(titles)
    }
  })

  it('leaves the sessions of saved templates out of the calendar and the lists', async () => {
    const own = ['100% FTP', 'RunXA', 'Run_A', 'back\\slash']
    const listed = await plannedWorkoutRepository.list(userId, { startDate: from, endDate: to })
    expect(listed.map(({ title }) => title).sort()).toEqual(own)

    const days = await getCalendarDataForUser(userId, from, to)
    expect(JSON.stringify(days)).toContain('RunXA')
    expect(JSON.stringify(days)).not.toContain('Template')
  })
})
