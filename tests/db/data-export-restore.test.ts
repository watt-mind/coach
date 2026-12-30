import { afterAll, beforeEach, expect, it, vi } from 'vitest'

import { prisma } from '../../server/utils/db'
import { UserUniverseCollector } from '../../server/utils/data-management/collector'
import { UserUniverseImporter } from '../../server/utils/data-management/importer'
import { transferUserData } from '../../server/utils/data-management/user-data-transfer'

const userId = 'export-athlete'
const otherId = 'export-other'
const email = `${userId}@example.test`
const day = new Date('2026-03-02T00:00:00.000Z')
const earlier = new Date('2026-01-01T10:00:00.000Z')

async function clear() {
  await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } })
  await prisma.user.deleteMany({ where: { email } })
  await prisma.chatRoom.deleteMany({ where: { id: { startsWith: 'export-' } } })
  await prisma.llmUsage.deleteMany({ where: { id: { startsWith: 'export-' } } })
  await prisma.exercise.deleteMany({ where: { id: { startsWith: 'export-' } } })
}

const read = async () =>
  JSON.parse(JSON.stringify(await new UserUniverseCollector(prisma, userId).bundle()))

/** The archive without its own date, with the lists in a fixed order. */
function comparable(archive: any): any {
  const { metadata, ...rest } = archive
  const sort = (value: any): any => {
    if (Array.isArray(value)) {
      const isRows = value.every((item) => item?.id)
      const items = value.map(sort)
      return isRows ? items.sort((a, b) => (a.id < b.id ? -1 : 1)) : items
    }
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sort(item)]))
  }
  return sort(rest)
}

const own = { userId }

async function fillAccount() {
  await prisma.user.create({
    data: {
      id: userId,
      email,
      ftp: 250,
      stripeCustomerId: 'export-customer',
      hrZones: [{ min: 1, max: 2 }],
      createdAt: earlier,
      nutritionSettings: { create: { mealPattern: [{ name: 'Lunch' }] } },
      mobilePushPreference: { create: { coachMessage: false } },
      emailPreferences: { create: { marketing: true } },
      trainingAvailability: { create: { dayOfWeek: 1, morning: true } },
      sportSettings: {
        create: { types: ['Ride'], isDefault: true, externalId: `default_${userId}` }
      },
      integrations: {
        create: { provider: 'strava', accessToken: 'secret-a', refreshToken: 'secret-b' }
      },
      apiKeys: { create: { name: 'My key', key: 'secret-c', prefix: 'secret-d' } },
      accounts: {
        create: { type: 'oauth', provider: 'x', providerAccountId: 'y', access_token: 'secret-e' }
      },
      shareTokens: { create: { resourceType: 'REPORT', resourceId: 'r', token: 'secret-f' } },
      oauthApps: {
        create: {
          name: 'My app',
          redirectUris: [],
          clientSecret: 'secret-g',
          webhookSecret: 'secret-h'
        }
      },
      mobilePushDevices: { create: { token: 'secret-i', platform: 'ios' } },
      auditLogs: {
        create: [
          { action: 'USER_LOGIN' },
          {
            action: 'REFERRAL_ATTRIBUTED',
            metadata: { referrer_user_id: otherId, code: 'secret-l', source: 'link' }
          }
        ]
      },
      sessions: { create: { sessionToken: 'secret-m', expires: day } },
      notifications: {
        create: [
          { title: 'Read', message: 'a', read: true, createdAt: earlier },
          { title: 'Unread', message: 'b', createdAt: earlier }
        ]
      },
      dashboards: {
        create: {
          name: 'Mine',
          layout: [],
          widgets: { create: { ownerId: userId, name: 'Load', config: { metric: 'tss' } } }
        }
      },
      customFieldDefinitions: {
        create: { entityType: 'WORKOUT', fieldKey: 'rpe2', label: 'RPE', dataType: 'NUMBER' }
      },
      strengthExerciseLibraryItems: {
        create: { title: 'Squat', aliases: ['KB'], targetMuscleGroups: ['Legs'] }
      },
      calendarNotes: {
        create: { startDate: day, title: 'Note', category: 'NOTE', externalId: 'n1' }
      },
      planProposals: { create: { kind: 'MISSED', changes: [] } },
      nutritionRecommendations: { create: { date: day, scope: 'MEAL', contextJson: { a: 1 } } },
      wellness: { create: { date: day, hrv: 50.5, rawJson: { a: null } } },
      memories: {
        create: {
          scope: 'GLOBAL',
          category: 'GOAL',
          content: 'c',
          normalizedKey: 'k',
          source: 'AUTO'
        }
      }
    }
  })
  await prisma.goal.create({
    data: {
      ...own,
      type: 'EVENT',
      title: 'Race',
      events: {
        create: {
          ...own,
          title: 'Race',
          date: day,
          course: { create: { name: 'race.gpx', distanceM: 10000, elevations: [100, 140.5, 90] } }
        }
      }
    }
  })

  // Another athlete's public plan, and the copy of it in a folder with a sub-folder.
  await prisma.trainingPlan.create({
    data: { id: 'export-public-plan', userId: otherId, isPublic: true }
  })
  await prisma.trainingPlanFolder.create({ data: { id: 'b-root', ...own, name: 'Root' } })
  await prisma.trainingPlanFolder.create({
    data: { id: 'a-child', ...own, name: 'Child', parentId: 'b-root' }
  })
  const plan = await prisma.trainingPlan.create({
    data: {
      id: 'export-own-plan',
      ...own,
      folderId: 'a-child',
      fromTemplateId: 'export-public-plan',
      blocks: {
        create: {
          order: 1,
          name: 'Base',
          type: 'BASE',
          primaryFocus: 'Endurance',
          startDate: day,
          durationWeeks: 1,
          weeks: {
            create: {
              weekNumber: 1,
              startDate: day,
              endDate: day,
              volumeTargetMinutes: 60,
              tssTarget: 50
            }
          }
        }
      }
    },
    include: { blocks: { include: { weeks: true } } }
  })
  await prisma.favoriteTrainingPlan.create({ data: { ...own, planId: 'export-public-plan' } })
  await prisma.plannedWorkout.create({
    data: {
      id: 'export-planned',
      ...own,
      externalId: 'p1',
      date: day,
      title: 'Session',
      tss: 0,
      durationSec: 600,
      shareToken: 'secret-j',
      syncStatus: 'SYNCED',
      lastStructureEditSource: 'REMOTE_IMPORT',
      lastStructureEditedAt: earlier,
      structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 600 }] },
      trainingWeekId: plan.blocks[0]!.weeks[0]!.id,
      publishTargets: { create: { provider: 'intervals' } },
      structureGenerationRuns: {
        create: { ...own, mode: 'X', generationRevision: 1, idempotencyKey: 'export-run' }
      }
    }
  })
  await prisma.exercise.create({
    data: { id: 'export-exercise', externalId: 'export-hevy', title: 'Bench press' }
  })
  const ride = { ...own, source: 'manual', date: day, title: 'Ride', durationSec: 600 }
  await prisma.workout.create({
    data: {
      ...ride,
      id: 'export-workout',
      externalId: 'w1',
      shareToken: 'secret-k',
      plannedWorkoutId: 'export-planned',
      exercises: {
        create: { exerciseId: 'export-exercise', sets: { create: { reps: 5, weight: 80 } } }
      },
      planAdherence: { create: { plannedWorkoutId: 'export-planned' } },
      streams: { create: { time: [0, 1, 2], watts: [100, 110, 120] } },
      fitFile: {
        create: { ...own, filename: 'a.fit', fileData: Buffer.from([1, 2, 255]), hash: 'h' }
      },
      personalBests: {
        create: { ...own, type: 'POWER_5M', category: 'CYCLE', value: 1, unit: 'W', date: day }
      },
      metricHistory: { create: { ...own, type: 'FTP', value: 250 } }
    }
  })
  await prisma.workout.create({
    data: {
      ...ride,
      id: 'export-duplicate',
      externalId: 'w2',
      isDuplicate: true,
      duplicateOf: 'export-workout',
      streamsV2: { create: { extrasMeta: { sessionSummary: { sport: 'running' } } } }
    }
  })
  await prisma.reportTemplate.create({
    data: { id: 'export-template', ...own, name: 'My report', inputConfig: {}, outputConfig: {} }
  })
  await prisma.report.create({
    data: {
      ...own,
      type: 'CUSTOM',
      status: 'COMPLETED',
      dateRangeStart: day,
      dateRangeEnd: day,
      templateId: 'export-template',
      workouts: { create: { workoutId: 'export-workout' } }
    }
  })

  await prisma.chatRoom.create({
    data: {
      id: 'export-room',
      users: { create: { ...own, lastSeen: day } },
      turns: {
        create: {
          id: 'export-turn',
          ...own,
          userMessageId: 'export-m1',
          status: 'COMPLETED',
          lineageId: 'l',
          events: { create: { type: 'STARTED' } }
        }
      },
      messages: {
        create: { id: 'export-m1', content: 'Hi', senderId: userId, turnId: 'export-turn' }
      }
    }
  })
  await prisma.bugReport.create({
    data: { ...own, title: 'Bug', description: 'd', chatRoomId: 'export-room' }
  })
  await prisma.chatRoom.create({
    data: {
      id: 'export-shared',
      users: { create: [{ userId }, { userId: otherId }] },
      messages: {
        create: [
          { id: 'export-s1', content: 'Mine', senderId: userId },
          { id: 'export-s2', content: 'private words of the other', senderId: otherId }
        ]
      }
    }
  })
  const usage = { provider: 'p', model: 'm', operation: 'chat', success: true }
  await prisma.llmUsage.createMany({
    data: [
      { id: 'export-u1', ...own, ...usage, turnId: 'export-turn' },
      { id: 'export-u2', userId: otherId, ...usage }
    ]
  })
}

/** What belongs to somebody else and has to come through a replacement untouched. */
async function rowsOfOthers() {
  return {
    room: await prisma.chatRoom.findUnique({
      where: { id: 'export-shared' },
      include: { messages: { orderBy: { id: 'asc' } }, users: { orderBy: { userId: 'asc' } } }
    }),
    usage: await prisma.llmUsage.findMany({ where: { userId: otherId } }),
    plans: await prisma.trainingPlan.findMany({
      where: { userId: otherId },
      orderBy: { id: 'asc' }
    }),
    favorites: await prisma.favoriteTrainingPlan.findMany({ where: { userId: otherId } }),
    coaching: await prisma.coachingRelationship.findMany({ where: { coachId: otherId } }),
    exercises: await prisma.exercise.findMany({ where: { id: { startsWith: 'export-' } } })
  }
}

beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id: otherId, email: `${otherId}@example.test` } })
  await fillAccount()
  await prisma.trainingPlan.create({
    data: { id: 'export-derived', userId: otherId, fromTemplateId: 'export-own-plan' }
  })
  await prisma.favoriteTrainingPlan.create({
    data: { userId: otherId, planId: 'export-own-plan' }
  })
  await prisma.coachingRelationship.create({ data: { coachId: otherId, athleteId: userId } })
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

it('exports neither secrets nor what other people wrote', async () => {
  const text = JSON.stringify(await read())

  expect(text).not.toMatch(/secret-[a-z]/)
  expect(text).not.toContain('private words of the other')
  expect(text).not.toContain(otherId)
  expect(text).toContain('My key')
  expect(text).toContain('My app')
})

it('replaces an account with its export, more than once, and leaves others alone', async () => {
  const archive = await read()
  const others = await rowsOfOthers()
  const [duplicate, primary] = archive.activities.workouts
  expect(primary.streams.watts).toEqual([100, 110, 120])
  // Without it, a later upload could not tell this recording from one of another sport.
  expect(duplicate.streams.extrasMeta).toEqual({ sessionSummary: { sport: 'running' } })

  for (let i = 0; i < 2; i++) {
    await prisma.workout.create({
      data: {
        ...own,
        externalId: 'later',
        source: 'manual',
        date: day,
        title: 'Later',
        durationSec: 1
      }
    })
    await new UserUniverseImporter(prisma).import(archive, { clearExisting: true })

    expect(comparable(await read())).toEqual(comparable(archive))
    expect(await rowsOfOthers()).toEqual(others)
  }
  expect(await prisma.integration.count({ where: own })).toBe(1)
  expect(await prisma.user.findUnique({ where: { id: userId } })).toMatchObject({
    stripeCustomerId: 'export-customer'
  })
})

it('keeps the links that an older export says nothing about', async () => {
  await prisma.favoriteTrainingPlan.create({ data: { ...own, planId: 'export-own-plan' } })
  const { goals } = (await read()).plans
  const archive = await read()
  delete archive.plans.favoritePlans
  for (const goal of archive.plans.goals) delete goal.events

  await new UserUniverseImporter(prisma).import(archive, { clearExisting: true })

  const restored = (await read()).plans
  expect(goals[0].events).toHaveLength(1)
  expect(restored.goals).toEqual(goals)
  expect(restored.favoritePlans.map((row: any) => row.planId).sort()).toEqual([
    'export-own-plan',
    'export-public-plan'
  ])
})

it('keeps the old data when a replacement fails half-way', async () => {
  const before = await read()
  const archive = await read()
  archive.system.notifications.push(archive.system.notifications[0])

  await expect(
    new UserUniverseImporter(prisma).import(archive, { clearExisting: true })
  ).rejects.toThrow()

  expect(comparable(await read())).toEqual(comparable(before))
})

it('restores an account that is gone, with the catalog entry under another id', async () => {
  const archive = await read()
  await prisma.user.delete({ where: { id: userId } })
  await prisma.trainingPlan.delete({ where: { id: 'export-public-plan' } })
  await prisma.exercise.update({
    where: { id: 'export-exercise' },
    data: { id: 'export-exercise-here', title: 'Name here' }
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

  await new UserUniverseImporter(prisma).import(archive)
  warn.mockRestore()

  const restored = comparable(await read())
  const expected = comparable(archive)
  for (const section of ['health', 'nutrition', 'ai', 'dashboards']) {
    expect(restored[section]).toEqual(expected[section])
  }
  expect(restored.system.notifications).toEqual(expected.system.notifications)
  expect(restored.plans.goals).toEqual(expected.plans.goals)
  expect(restored.plans.events).toEqual(expected.plans.events)
  expect(restored.plans.events[0].course).toMatchObject({ distanceM: 10000 })
  expect(restored.plans.trainingPlans).toMatchObject([
    { id: 'export-own-plan', folderId: 'a-child', fromTemplateId: null }
  ])
  expect(restored.plans.favoritePlans).toEqual([])
  expect(restored.activities.plannedWorkouts).toEqual(expected.activities.plannedWorkouts)
  const workout = restored.activities.workouts.find((row: any) => row.id === 'export-workout')
  expect(workout.exercises).toMatchObject([
    { exercise: { id: 'export-exercise-here', title: 'Name here' }, sets: [{ reps: 5 }] }
  ])
})

it('gives the data to an account with the same email and another id', async () => {
  const archive = await read()
  await prisma.user.delete({ where: { id: userId } })
  await prisma.user.create({ data: { id: 'export-new-id', email, referralCode: 'export-code' } })
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})

  const user = await new UserUniverseImporter(prisma).import(archive, { clearExisting: true })
  log.mockRestore()

  expect(user).toMatchObject({ id: 'export-new-id', ftp: 250, referralCode: 'export-code' })
  expect(await prisma.workout.count({ where: { userId: 'export-new-id' } })).toBe(2)
  expect(
    await prisma.sportSettings.findFirst({ where: { userId: 'export-new-id' } })
  ).toMatchObject({ externalId: 'default_export-new-id' })
})

it('clears only the own chats when a transfer replaces them', async () => {
  const others = await rowsOfOthers()
  const source = new Proxy(prisma as any, {
    get: (target, model) =>
      typeof model === 'string' && model.startsWith('chat')
        ? { count: async () => 0, findMany: async () => [] }
        : target[model]
  })

  await transferUserData(source, prisma as any, {
    sourceUserId: userId,
    targetUserId: userId,
    sections: ['chat'],
    replace: true
  })

  expect(await prisma.chatRoom.findUnique({ where: { id: 'export-room' } })).toBeNull()
  const shared = (await rowsOfOthers()).room!
  expect(shared.messages).toEqual(others.room!.messages.filter((m) => m.senderId === otherId))
  expect(shared.users).toEqual(others.room!.users.filter((user) => user.userId === otherId))
})

it('reports a table that a replacing transfer could not clear', async () => {
  const target = new Proxy(prisma as any, {
    get: (client, model) =>
      model === 'goal'
        ? { deleteMany: () => Promise.reject(new Error('locked')), createMany: async () => ({}) }
        : client[model]
  })

  const report = await transferUserData(prisma as any, target, {
    sourceUserId: userId,
    targetUserId: userId,
    sections: ['goals'],
    replace: true
  })

  expect(report.totals.failed).toBe(1)
  expect(report.tables[0]!.errors).toEqual(['could not clear: locked'])
})
