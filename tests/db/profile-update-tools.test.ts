import { afterAll, beforeEach, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))

vi.mock('../../server/utils/auth-guard', () => ({
  requireAuth: async (event: any) => ({ id: event.userId })
}))

const { prisma } = await import('../../server/utils/db')
vi.stubGlobal('prisma', prisma)
const patchProfile = (await import('../../server/api/profile/index.patch')).default as any
const { profileTools } = await import('../../server/utils/ai-tools/profile')

const { calculatePaceZones } = await import('../../server/utils/zones')

const ids = ['profile-settings', 'profile-chat']

async function clear() {
  await prisma.user.deleteMany({ where: { id: { in: ids } } })
}

async function savedState(userId: string) {
  const [user, profile, goals, history, wellness, measurements] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { ftp: true, lthr: true, weight: true, height: true, city: true }
    }),
    prisma.sportSettings.findFirstOrThrow({
      where: { userId, isDefault: true },
      select: { ftp: true, lthr: true, powerZones: true, hrZones: true }
    }),
    prisma.goal.findMany({ where: { userId }, select: { currentValue: true } }),
    prisma.metricHistory.findMany({
      where: { userId },
      orderBy: { type: 'asc' },
      select: { type: true, value: true, oldValue: true }
    }),
    prisma.wellness.findMany({ where: { userId }, select: { weight: true } }),
    prisma.bodyMeasurementEntry.findMany({
      where: { userId },
      orderBy: { metricKey: 'asc' },
      select: { metricKey: true, value: true, unit: true, source: true }
    })
  ])
  return { user, profile, goals, history, wellness, measurements }
}

beforeEach(async () => {
  await clear()
  for (const id of ids) {
    await prisma.user.create({
      data: { id, email: `${id}@example.test`, ftp: 200, weight: 75, weightUnits: 'Pounds' }
    })
    await prisma.goal.create({
      data: { userId: id, type: 'PERFORMANCE', title: 'FTP', metric: 'FTP', targetValue: 300 }
    })
  }
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

it('saves the same from the chat as from Settings (CW-1342)', async () => {
  const [settingsUser, chatUser] = ids as [string, string]
  const values = { ftp: 250, lthr: 165, weight: 154, height: 180, city: 'Boulder' }
  const call = { toolCallId: '1', messages: [], context: {} } as any

  await patchProfile({ userId: settingsUser, body: { ...values, weightUnits: 'Pounds' } })
  const tools = profileTools(chatUser, 'UTC', { aiRequireToolApproval: false } as any)
  expect(await tools.update_user_profile.execute!(values, call)).toMatchObject({ success: true })

  const chat = await savedState(chatUser)
  expect(chat).toEqual(await savedState(settingsUser))
  expect(chat).toMatchObject({
    user: { ftp: 250, weight: 69.85 },
    profile: { ftp: 250, lthr: 165 },
    goals: [{ currentValue: 250 }],
    wellness: [{ weight: 69.85 }]
  })
  expect(chat.history).toHaveLength(2)
  expect(chat.measurements).toHaveLength(2)

  const profile = await prisma.sportSettings.findFirstOrThrow({ where: { userId: chatUser } })
  await tools.update_sport_settings.execute!({ id: profile.id, ftp: 260 }, call)
  const after = await savedState(chatUser)
  expect(after).toMatchObject({
    user: { ftp: 260 },
    profile: { ftp: 260 },
    goals: [{ currentValue: 260 }]
  })
  expect(after.profile.powerZones).not.toEqual(chat.profile.powerZones)
})

it('stores a height in inches as whole centimetres, once (CW-1342)', async () => {
  const userId = ids[1]!
  await prisma.user.update({ where: { id: userId }, data: { heightUnits: 'ft/in' } })
  const tools = profileTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
  const call = { toolCallId: '1', messages: [], context: {} } as any

  // 177.8 cm
  await tools.update_user_profile.execute!({ height: 70 }, call)
  await tools.update_user_profile.execute!({ height: 70 }, call)

  const { user, measurements } = await savedState(userId)
  expect(user.height).toBe(178)
  expect(measurements).toMatchObject([{ metricKey: 'height', value: 178 }])
})

it('keeps the pace zones of an unchanged pace, and renamed zones their names (CW-1342)', async () => {
  const userId = ids[1]!
  const tools = profileTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
  const call = { toolCallId: '1', messages: [], context: {} } as any
  const paceZones = calculatePaceZones(4).map((zone, i) => ({
    ...zone,
    name: `Mine ${i}`,
    max: i === 1 ? 3.6 : zone.max
  }))
  const { id } = await prisma.sportSettings.create({
    data: { userId, name: 'Run', types: ['Run'], externalId: 'run', thresholdPace: 4, paceZones }
  })
  const stored = async () =>
    (await prisma.sportSettings.findUniqueOrThrow({ where: { id } })).paceZones as any[]

  await tools.update_sport_settings.execute!({ id, name: 'Running', thresholdPace: 4 }, call)
  expect(await stored()).toEqual(paceZones)

  await tools.update_sport_settings.execute!({ id, thresholdPace: 5 }, call)
  const moved = await stored()
  expect(moved.map(({ name }) => name)).toEqual(paceZones.map(({ name }) => name))
  expect(moved[0].max).toBe(4)
})
