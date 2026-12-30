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

const { sportSettingsRepository } =
  await import('../../server/utils/repositories/sportSettingsRepository')
const { calculatePaceZones } = await import('../../server/utils/zones')

const { transferUserData } = await import('../../server/utils/data-management/user-data-transfer')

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

  const renamed = calculatePaceZones(4).map((zone, i) => ({ ...zone, name: `Mine ${i}` }))
  await prisma.sportSettings.update({ where: { id }, data: { paceZones: renamed } })
  await tools.update_sport_settings.execute!({ id, thresholdPace: 5 }, call)
  const moved = await stored()
  expect(moved.map(({ name }) => name)).toEqual(paceZones.map(({ name }) => name))
  expect(moved[0].max).toBe(4)
})

it('keeps the heart rates and FTP of the user and the Default profile the same (CW-1344)', async () => {
  const [settingsUser, chatUser] = ids as [string, string]
  const call = { toolCallId: '1', messages: [], context: {} } as any
  const select = { ftp: true, lthr: true, maxHr: true, restingHr: true }
  const both = async (userId: string) => [
    await prisma.user.findUniqueOrThrow({ where: { id: userId }, select }),
    await prisma.sportSettings.findFirstOrThrow({ where: { userId, isDefault: true }, select })
  ]
  const first = { ftp: 250, lthr: 165, maxHr: 188, restingHr: 52 }
  const second = { ftp: 260, lthr: 168, maxHr: 190, restingHr: 50 }
  const tools = profileTools(chatUser, 'UTC', { aiRequireToolApproval: false } as any)
  const defaultOf = (userId: string) =>
    prisma.sportSettings.findFirstOrThrow({ where: { userId, isDefault: true } })

  await patchProfile({ userId: settingsUser, body: first })
  await tools.update_user_profile.execute!(first, call)
  expect(await both(settingsUser)).toEqual([first, first])
  expect(await both(chatUser)).toEqual([first, first])

  const { id } = await defaultOf(chatUser)
  await tools.update_sport_settings.execute!({ id, name: 'Everything' }, call)
  expect(await both(chatUser)).toEqual([first, first])

  await tools.update_sport_settings.execute!({ id, ...second }, call)
  await patchProfile({
    userId: settingsUser,
    body: { sportSettings: [{ id: (await defaultOf(settingsUser)).id, types: [], ...second }] }
  })
  expect(await both(chatUser)).toEqual([second, second])
  expect(await both(settingsUser)).toEqual([second, second])
})

it('does not bring back an older value that the Default profile still has (CW-1344)', async () => {
  const userId = ids[1]!
  const { id } = await sportSettingsRepository.getDefault(userId)
  await prisma.sportSettings.update({ where: { id }, data: { restingHr: 60 } })
  await prisma.user.update({ where: { id: userId }, data: { restingHr: 52 } })

  // The Settings form sends every value of the profile
  await patchProfile({
    userId,
    body: { sportSettings: [{ id, types: [], name: 'Everything', restingHr: 60, lthr: 165 }] }
  })

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
  expect(user).toMatchObject({ restingHr: 52, lthr: 165 })
})

it('keeps newer values of a profile whose form sends only a new name (CW-1346)', async () => {
  const userId = ids[0]!
  const { id } = await sportSettingsRepository.getDefault(userId)
  const values = { types: ['Ride'], ftp: 280, lthr: 165, thresholdPace: 4 }
  await patchProfile({
    userId,
    body: { sportSettings: [{ id, ...values, paceZones: calculatePaceZones(4) }] }
  })
  const before = await prisma.sportSettings.findUniqueOrThrow({ where: { id } })

  await patchProfile({ userId, body: { sportSettings: [{ id, name: 'Mine' }] } })

  const after = await prisma.sportSettings.findUniqueOrThrow({ where: { id } })
  expect(after).toEqual({ ...before, name: 'Mine', updatedAt: after.updatedAt })
  expect(await prisma.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({
    ftp: 280,
    lthr: 165
  })
})

it('does not create a deleted profile again from a few changes (CW-1346)', async () => {
  const userId = ids[0]!
  const save = (setting: object) => patchProfile({ userId, body: { sportSettings: [setting] } })

  await expect(save({ id: 'gone', ftp: 300 })).rejects.toMatchObject({ statusCode: 404 })
  await expect(save({ ftp: 300 })).rejects.toMatchObject({ statusCode: 400 })
  expect(await prisma.sportSettings.count({ where: { userId, isDefault: false } })).toBe(0)
})

it('tells in the chat when custom zones of the Default profile stay (CW-1346)', async () => {
  const userId = ids[1]!
  const tools = profileTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
  const call = { toolCallId: '1', messages: [], context: {} } as any
  const { id } = await sportSettingsRepository.getDefault(userId)
  const powerZones = [{ name: 'Mine', min: 0, max: 150 }]
  await prisma.sportSettings.update({ where: { id }, data: { powerZones } })

  expect(await tools.update_user_profile.execute!({ ftp: 260 }, call)).toMatchObject({
    success: true,
    zones_not_moved: ['power']
  })
})

it('copies an account without making a second Default profile (CW-1346)', async () => {
  const [sourceUserId, targetUserId] = ids as [string, string]
  await sportSettingsRepository.getDefault(sourceUserId)
  await sportSettingsRepository.getDefault(targetUserId)

  // Another database: its row has an id that the target doesn't have
  const source = prisma.$extends({
    query: {
      sportSettings: {
        findMany: async ({ args, query }) =>
          (await query(args)).map((row) => ({ ...row, id: `copy-${row.id}` }))
      }
    }
  })
  await transferUserData(source, prisma, { sourceUserId, targetUserId, sections: ['settings'] })

  const where = { userId: targetUserId, isDefault: true }
  expect(await prisma.sportSettings.count({ where })).toBe(1)
})

it('saves a weight on the day it was for, and keeps a newer one as the current weight (CW-1588)', async () => {
  const userId = ids[1]!
  const tools = profileTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
  const DAY = 86_400_000
  const day = (daysAgo: number) =>
    new Date(new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10))
  const { id: wellnessId } = await prisma.wellness.create({
    data: {
      userId,
      date: day(0),
      weight: 71,
      lastSource: 'withings',
      history: [{ source: 'withings', changes: 'created' }]
    }
  })
  await prisma.bodyMeasurementEntry.create({
    data: {
      userId,
      recordedAt: day(0),
      metricKey: 'weight',
      value: 71,
      unit: 'kg',
      source: 'withings',
      sourceRefType: 'wellness',
      sourceRefId: wellnessId
    }
  })
  await prisma.user.update({ where: { id: userId }, data: { weight: 71 } })
  const weights = async () =>
    (await prisma.wellness.findMany({ where: { userId }, orderBy: { date: 'asc' } })).map(
      ({ date, weight }) => [date.toISOString(), weight]
    )
  const context = { isApproved: true, preparedAt: new Date(day(0).getTime() - 600_000) }
  const input = { weight: 70, weight_unit: 'kg' as const }

  // Approved the day after the athlete told it
  const approved = (await tools.update_user_profile.execute!(input, {
    toolCallId: '1',
    messages: [],
    context
  } as any)) as any
  expect(approved).toMatchObject({ success: true, is_current_weight: false })
  expect(await weights()).toEqual([
    [day(1).toISOString(), 70],
    [day(0).toISOString(), 71]
  ])
  expect((await savedState(userId)).user.weight).toBe(71)
  const entries = await prisma.bodyMeasurementEntry.findMany({
    where: { userId, source: 'profile_manual' }
  })
  expect(entries).toMatchObject([{ value: 70, recordedAt: context.preparedAt }])

  // The newest one is the current weight, also when it is from an earlier day
  await prisma.wellness.deleteMany({ where: { userId } })
  await prisma.bodyMeasurementEntry.deleteMany({ where: { userId } })
  const effective_date = day(2).toISOString().slice(0, 10)
  const named = await tools.update_user_profile.execute!({ ...input, effective_date }, {
    toolCallId: '2',
    messages: [],
    context: {}
  } as any)
  expect(named).toMatchObject({ weight_date: effective_date, is_current_weight: true })
  expect(await weights()).toEqual([[day(2).toISOString(), 70]])
  expect((await savedState(userId)).user.weight).toBe(70)
})

it('keeps weigh-ins in the order they were made, whenever they are approved (CW-1596)', async () => {
  const userId = ids[1]!
  const tools = profileTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
  const today = new Date().toISOString().slice(0, 10)
  const midnight = Date.parse(`${today}T00:00:00Z`)
  const save = (weight: number, preparedAt: Date) =>
    tools.update_user_profile.execute!({ weight, weight_unit: 'kg' }, {
      toolCallId: String(weight),
      messages: [],
      context: { isApproved: true, preparedAt }
    } as any)
  const state = async () => ({
    current: (await savedState(userId)).user.weight,
    days: (await prisma.wellness.findMany({ where: { userId }, orderBy: { date: 'asc' } })).map(
      (row) => row.weight
    ),
    measured: (
      await prisma.bodyMeasurementEntry.findMany({
        where: { userId },
        orderBy: { recordedAt: 'asc' }
      })
    ).map((row) => row.value)
  })

  // Today: at midnight and now
  await save(72, new Date())
  expect(await save(70, new Date(midnight))).toMatchObject({
    success: true,
    weight_date: today,
    is_current_weight: false
  })
  expect(await state()).toEqual({ current: 72, days: [72], measured: [70, 72] })

  // Yesterday: the evening was approved before the morning
  await save(73, new Date(midnight - 4 * 3_600_000))
  await save(74, new Date(midnight - 16 * 3_600_000))
  expect(await state()).toEqual({ current: 72, days: [73, 72], measured: [74, 73, 70, 72] })
  // The same request once more
  await save(74, new Date(midnight - 16 * 3_600_000))
  expect((await state()).measured).toHaveLength(4)
})

it('takes the weight that the athlete names for a day over a scale of that day (CW-1596)', async () => {
  const userId = ids[1]!
  const tools = profileTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
  const today = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)
  const yesterday = new Date(today - 86_400_000)
  const measure = (value: number, hour: number, source: string) =>
    prisma.bodyMeasurementEntry.create({
      data: {
        userId,
        recordedAt: new Date(yesterday.getTime() + hour * 3_600_000),
        metricKey: 'weight',
        value,
        unit: 'kg',
        source
      }
    })
  const say = (weight: number) =>
    tools.update_user_profile.execute!(
      { weight, weight_unit: 'kg', effective_date: yesterday.toISOString().slice(0, 10) },
      { toolCallId: String(weight), messages: [], context: {} } as any
    )
  const dayWeight = async () =>
    (await prisma.wellness.findFirstOrThrow({ where: { userId, date: yesterday } })).weight

  await prisma.user.update({ where: { id: userId }, data: { weight: 72 } })
  await measure(72, 18, 'withings')
  expect(await say(71)).toMatchObject({ success: true, is_current_weight: false })
  expect(await dayWeight()).toBe(71)
  // Corrected once more
  await say(70)
  expect(await dayWeight()).toBe(70)
  expect((await savedState(userId)).user.weight).toBe(72)

  // Also over what the athlete told that evening, which was the current weight
  await measure(73, 20, 'profile_manual')
  expect(await say(71.5)).toMatchObject({ is_current_weight: true })
  expect(await dayWeight()).toBe(71.5)
  expect((await savedState(userId)).user.weight).toBe(71.5)
})
