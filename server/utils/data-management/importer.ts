import { Prisma } from '@prisma/client'
import { v4 as uuidv4 } from 'uuid'
import { copyChatFiles, hasPrivateChatFiles } from '../../utils/chat-files'
import { lockUser } from '../../utils/user-lock'

type Row = Record<string, any>

// Rows can carry whole JSON documents, recordings or files.
const BATCH_SIZE = 100
const LARGE_ROW_BATCH_SIZE = 10
const LARGE_ROW_MODELS = new Set(['fitFile', 'workoutStream'])

/**
 * Belongs to the account in this database and not to the athlete's data, so an account that is
 * replaced keeps its own.
 */
const ACCOUNT_FIELDS = [
  'id',
  'createdAt',
  'emailVerified',
  'emailOwnershipConfirmed',
  'signInMethodsResetAt',
  'emailStatus',
  'emailError',
  'isAdmin',
  'lastLoginAt',
  'lastLoginIp',
  'registrationIp',
  'registrationCountry',
  'deactivatedAt',
  'deactivationReason',
  'trialEndsAt',
  'subscriptionPeriodEnd',
  'subscriptionStartedAt',
  'pendingSubscriptionTier',
  'pendingSubscriptionPeriodEnd',
  'shareRewardClaimedAt',
  'shareRewardDaysGranted',
  'referralCode',
  'referredByUserId'
]

/**
 * Columns that can point to a row the archive does not hold. Without that row in the database, a
 * link is cleared and a row that needs it is left out.
 */
const LINKS: Record<string, Record<string, { model: string; required?: boolean }>> = {
  user: { referredByUserId: { model: 'user' } },
  trainingPlan: {
    goalId: { model: 'goal' },
    folderId: { model: 'trainingPlanFolder' },
    teamId: { model: 'team' }
  },
  trainingPlanPublicSampleWeek: { weekId: { model: 'trainingWeek', required: true } },
  favoriteTrainingPlan: { planId: { model: 'trainingPlan', required: true } },
  plannedWorkout: { trainingWeekId: { model: 'trainingWeek' } },
  workout: {
    plannedWorkoutId: { model: 'plannedWorkout' },
    oauthAppId: { model: 'oAuthApp' }
  },
  planAdherence: { plannedWorkoutId: { model: 'plannedWorkout', required: true } },
  fitFile: { workoutId: { model: 'workout' } },
  metricHistory: { workoutId: { model: 'workout' } },
  personalBest: { workoutId: { model: 'workout' } },
  workoutTemplate: { folderId: { model: 'workoutTemplateFolder' } },
  chatTurn: { userId: { model: 'user', required: true } },
  chatMessage: { turnId: { model: 'chatTurn' } },
  userMemory: { roomId: { model: 'chatRoom' } },
  activityRecommendation: { plannedWorkoutId: { model: 'plannedWorkout' } },
  report: { templateId: { model: 'reportTemplate' } },
  reportWorkout: { workoutId: { model: 'workout', required: true } },
  reportNutrition: { nutritionId: { model: 'nutrition', required: true } },
  llmUsage: { turnId: { model: 'chatTurn' } },
  widget: { dashboardId: { model: 'dashboard' } }
}

const columnsByModel = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name[0]!.toLowerCase() + model.name.slice(1),
    new Map(
      model.fields
        .filter((field) => field.kind !== 'object')
        .map((field) => [field.name, field.type as string])
    )
  ])
)

/** The columns of a row, without relations and columns that no longer exist. */
function toColumns(model: string, row: Row): Row {
  const columns = columnsByModel.get(model)!
  return Object.fromEntries(
    Object.entries(row)
      .filter(([name]) => columns.has(name))
      .map(([name, value]) => [
        name,
        value === null && columns.get(name) === 'Json' ? Prisma.DbNull : value
      ])
  )
}

const listOf = (rows: Row[] | undefined, relation: string): Row[] =>
  (rows ?? []).flatMap((row) => row[relation] ?? [])

/** The lists of an archive that hold one table of the athlete each. */
function ownTables(universe: any): Array<[model: string, rows: Row[] | undefined]> {
  const { profile, plans, activities, health, nutrition, ai, dashboards, system } = universe
  const settings = profile.nutritionSettings
  const push = profile.mobilePushPreference
  return [
    ['userNutritionSettings', settings === undefined ? undefined : settings ? [settings] : []],
    ['mobilePushPreference', push === undefined ? undefined : push ? [push] : []],
    ['emailPreference', profile.emailPreferences],
    ['trainingAvailability', profile.trainingAvailability],
    ['sportSettings', profile.sportSettings],
    ['goal', plans?.goals],
    ['event', plans?.events],
    ['trainingPlanFolder', plans?.planFolders],
    ['trainingPlan', plans?.trainingPlans],
    ['favoriteTrainingPlan', plans?.favoritePlans],
    ['weeklyTrainingPlan', plans?.weeklyTrainingPlans],
    ['plannedWorkout', activities?.plannedWorkouts],
    ['workout', activities?.workouts],
    ['fitFile', activities?.fitFiles],
    ['workoutTemplateFolder', activities?.workoutTemplateFolders],
    ['workoutTemplate', activities?.workoutTemplates],
    ['strengthExerciseLibraryItem', activities?.strengthExercises],
    ['calendarNote', activities?.calendarNotes],
    ['personalBest', activities?.personalBests],
    ['metricHistory', activities?.metricHistory],
    ['wellness', health?.wellness],
    ['dailyMetric', health?.dailyMetrics],
    ['dailyCheckin', health?.dailyCheckins],
    ['bodyMeasurementEntry', health?.bodyMeasurementEntries],
    ['athleteJourneyEvent', health?.journeyEvents],
    ['nutrition', nutrition?.nutrition],
    ['nutritionPlan', nutrition?.nutritionPlans],
    ['nutritionRecommendation', nutrition?.nutritionRecommendations],
    ['recommendation', ai?.recommendations],
    ['activityRecommendation', ai?.activityRecommendations],
    ['reportTemplate', ai?.reportTemplates],
    ['report', ai?.reports],
    ['planProposal', ai?.planProposals],
    ['scoreTrendExplanation', ai?.scoreTrendExplanations],
    ['userMemory', ai?.memories],
    ['dashboard', dashboards?.dashboards],
    ['widget', dashboards?.widgets],
    ['customFieldDefinition', dashboards?.customFieldDefinitions],
    ['userNotification', system?.notifications]
  ]
}

const OWNER_COLUMN: Record<string, string> = {
  dashboard: 'ownerId',
  widget: 'ownerId',
  customFieldDefinition: 'ownerId'
}

/** Rows that a table can point to within itself are linked once all of them exist. */
const SELF_LINKS: Record<string, string> = {
  trainingPlanFolder: 'parentId',
  workoutTemplateFolder: 'parentId',
  trainingPlan: 'fromTemplateId',
  workout: 'duplicateOf'
}

/** Writes the rows of one archive in one transaction. */
class ArchiveWriter {
  private known = new Map<string, Set<string>>()

  constructor(
    private tx: any,
    private universe: any,
    private userId: string
  ) {}

  /** Which of these rows are in the database. */
  private async findKnown(model: string, ids: string[]) {
    const known = this.known.get(model) ?? new Set<string>()
    this.known.set(model, known)
    const unknown = [...new Set(ids)].filter((id) => !known.has(id))
    for (let i = 0; i < unknown.length; i += 1000) {
      const rows: Array<{ id: string }> = await this.tx[model].findMany({
        where: { id: { in: unknown.slice(i, i + 1000) } },
        select: { id: true }
      })
      for (const { id } of rows) known.add(id)
    }
    return known
  }

  /** Clears links to rows that are not there, and leaves out rows that cannot do without. */
  async withoutMissingLinks(model: string, rows: Row[]) {
    let kept = rows.map((row) => ({ ...row }) as Row)
    for (const [column, link] of Object.entries(LINKS[model] ?? {})) {
      const ids = kept.flatMap((row) => (row[column] ? [row[column] as string] : []))
      const known = await this.findKnown(link.model, ids)
      const isMissing = (row: Row) => row[column] && !known.has(row[column])
      const missing = kept.filter(isMissing)
      if (missing.length === 0) continue
      console.warn(
        `${missing.length} ${model} rows point to a ${link.model} that is not in the archive: ` +
          (link.required ? 'left out' : 'link removed')
      )
      if (link.required) kept = kept.filter((row) => !isMissing(row))
      else for (const row of missing) row[column] = null
    }
    return kept
  }

  private async insert(model: string, rows: Row[] | undefined, options: { shared?: boolean } = {}) {
    if (!rows?.length) return
    const selfLink = SELF_LINKS[model]
    const linked = await this.withoutMissingLinks(model, rows)
    const size = LARGE_ROW_MODELS.has(model) ? LARGE_ROW_BATCH_SIZE : BATCH_SIZE
    for (let i = 0; i < linked.length; i += size) {
      const data = linked
        .slice(i, i + size)
        .map((row) => toColumns(model, selfLink ? { ...row, [selfLink]: null } : row))
      await this.tx[model].createMany({
        data,
        ...(options.shared && { skipDuplicates: true })
      })
    }
    const known = this.known.get(model) ?? new Set<string>()
    this.known.set(model, known)
    for (const { id } of linked) if (id) known.add(id)

    if (!selfLink) return
    const children = linked.filter((row) => row[selfLink])
    const parents = await this.findKnown(
      model,
      children.map((row) => row[selfLink])
    )
    for (const { id, updatedAt, [selfLink]: parentId } of children) {
      if (parents.has(parentId)) {
        await this.tx[model].update({ where: { id }, data: { [selfLink]: parentId, updatedAt } })
      }
    }
  }

  async write() {
    const { plans, activities, nutrition, ai } = this.universe
    // Every table is written after those it points to.
    const written = new Set<string>()
    const tables = new Map(ownTables(this.universe))
    const insertOwn = async (model: string) => {
      written.add(model)
      await this.insert(model, tables.get(model))
    }

    await insertOwn('goal')
    await insertOwn('event')
    await this.insert('eventCourse', listOf(plans?.events, 'course'))
    await this.linkGoalEvents(plans?.goals ?? [])
    await insertOwn('trainingPlanFolder')
    await insertOwn('trainingPlan')
    const blocks = listOf(plans?.trainingPlans, 'blocks')
    await this.insert('trainingBlock', blocks)
    await this.insert('trainingWeek', listOf(blocks, 'weeks'))
    await this.insert('trainingPlanPublicSampleWeek', listOf(plans?.trainingPlans, 'sampleWeeks'))

    await insertOwn('plannedWorkout')
    const planned = activities?.plannedWorkouts
    await this.insert('plannedWorkoutPublishTarget', listOf(planned, 'publishTargets'))
    await this.insert('workoutStructureGenerationRun', listOf(planned, 'structureGenerationRuns'))
    await insertOwn('workout')
    await this.insertWorkoutDetails(activities?.workouts ?? [])
    tables.set('fitFile', activities?.fitFiles?.map(withFileBytes))
    await insertOwn('workoutTemplateFolder')

    await insertOwn('nutrition')
    await insertOwn('nutritionPlan')
    await this.insert('nutritionPlanMeal', listOf(nutrition?.nutritionPlans, 'meals'))

    await this.insertChats(ai?.rooms ?? [])
    await insertOwn('reportTemplate')
    await insertOwn('report')
    await this.insert('reportWorkout', listOf(ai?.reports, 'workouts'))
    await this.insert('reportNutrition', listOf(ai?.reports, 'nutrition'))
    await this.insertUsage(ai?.llmUsage ?? [])
    await insertOwn('dashboard')

    // These point to nothing or to the tables above.
    for (const model of tables.keys()) if (!written.has(model)) await insertOwn(model)
  }

  private async linkGoalEvents(goals: Row[]) {
    for (const { id, events, updatedAt } of goals) {
      if (!events?.length) continue
      const known = await this.findKnown(
        'event',
        events.map((event: Row) => event.id)
      )
      const connect = events.filter((event: Row) => known.has(event.id))
      await this.tx.goal.update({
        where: { id },
        data: { events: { connect: connect.map((event: Row) => ({ id: event.id })) }, updatedAt }
      })
    }
  }

  private async insertWorkoutDetails(workouts: Row[]) {
    await this.insert(
      'workoutStream',
      workouts.flatMap(({ streams }) => (streams ? [streams] : []))
    )
    await this.insert(
      'planAdherence',
      workouts.flatMap(({ planAdherence }) => (planAdherence ? [planAdherence] : []))
    )
    const exercises = listOf(workouts, 'exercises')
    const catalogIds = await this.importExerciseCatalog(exercises)
    await this.insert(
      'workoutExercise',
      exercises.map((row) => ({ ...row, exerciseId: catalogIds.get(row.exerciseId) }))
    )
    await this.insert('workoutSet', listOf(exercises, 'sets'))
  }

  /**
   * The exercise catalog is shared by all athletes: what it has stays as it is, and only missing
   * exercises are added. Returns the id here for every exercise id of the archive.
   */
  private async importExerciseCatalog(workoutExercises: Row[]) {
    const catalog = new Map<string, Row>()
    for (const { exerciseId, exercise } of workoutExercises) {
      // Older archives hold only the id.
      if (exercise || !catalog.has(exerciseId)) {
        catalog.set(
          exerciseId,
          exercise ?? { id: exerciseId, title: 'Unknown exercise', secondaryMuscles: [] }
        )
      }
    }
    const ids = new Map<string, string>()
    if (catalog.size === 0) return ids

    const externalIds = [...catalog.values()].flatMap(({ externalId }) => externalId ?? [])
    const existing: Array<{ id: string; externalId: string | null }> =
      await this.tx.exercise.findMany({
        where: { OR: [{ id: { in: [...catalog.keys()] } }, { externalId: { in: externalIds } }] },
        select: { id: true, externalId: true }
      })
    const missing: Row[] = []
    for (const [id, exercise] of catalog) {
      const found =
        existing.find((row) => row.id === id) ??
        existing.find((row) => row.externalId && row.externalId === exercise.externalId)
      ids.set(id, found?.id ?? id)
      if (!found) missing.push(exercise)
    }
    await this.insert('exercise', missing)
    return ids
  }

  /**
   * A room that is still there is used by somebody else too. It and its messages stay as they are;
   * the athlete joins again, and only what is missing is added.
   */
  private async insertChats(rooms: Row[]) {
    const shared = { shared: true }
    await this.insert('chatRoom', rooms, shared)
    await this.insert(
      'chatParticipant',
      rooms.map(({ id, lastSeen }) => ({ roomId: id, userId: this.userId, lastSeen })),
      shared
    )
    const turns = await this.withoutMissingLinks('chatTurn', listOf(rooms, 'turns'))
    await this.insert('chatTurn', turns, shared)
    await this.insert('chatTurnEvent', listOf(turns, 'events'), shared)
    await this.insert('chatTurnToolExecution', listOf(turns, 'toolExecutions'), shared)
    await this.insert('chatMessage', listOf(rooms, 'messages'), shared)
  }

  /**
   * Usage rows outlive their account, without its id. Those of the archive are written anew; a row
   * that belongs to another account stays.
   */
  private async insertUsage(usage: Row[]) {
    for (let i = 0; i < usage.length; i += 1000) {
      const rows = usage.slice(i, i + 1000)
      await this.tx.llmUsage.deleteMany({
        where: {
          id: { in: rows.map(({ id }) => id) },
          OR: [{ userId: null }, { userId: this.userId }]
        }
      })
      await this.insert('llmUsage', rows, { shared: true })
    }
  }
}

function withFileBytes({ fileData, ...file }: Row): Row {
  // Streamed exports use Buffer JSON. Older CLI exports stringify Uint8Array as indexed keys.
  const bytes = fileData.type === 'Buffer' ? fileData.data : Object.values(fileData)
  if (
    !Array.isArray(bytes) ||
    !bytes.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
  )
    throw new Error('Invalid FIT file bytes')
  return { ...file, fileData: Buffer.from(bytes) }
}

/**
 * UserUniverseImporter:
 * Injects a gathered user universe into the database.
 */
export class UserUniverseImporter {
  constructor(private prisma: any) {}

  /**
   * Main entry point for importing a user package.
   */
  async import(data: any, options: { clearExisting?: boolean; emailOverride?: string } = {}) {
    const { clearExisting, emailOverride } = options
    let universe = this.sanitize(data)

    const originalUserId = universe.profile.id
    const email = emailOverride || universe.profile.email
    universe.profile.email = email

    const existingUser = await this.prisma.user.findUnique({ where: { email } })
    if (existingUser && !clearExisting) {
      throw new Error(`User with email ${email} already exists. Use --clear to replace.`)
    }

    let targetUserId = originalUserId
    if (existingUser) targetUserId = existingUser.id
    // The original account can exist here under another email.
    else if (
      emailOverride &&
      (await this.prisma.user.findUnique({ where: { id: originalUserId } }))
    ) {
      targetUserId = uuidv4()
    }
    if (targetUserId !== originalUserId) {
      console.log(`Remapping user ID from ${originalUserId} to ${targetUserId}`)
      universe = this.remapUserIds(universe, originalUserId, targetUserId)
    }

    const user = await this.prisma.$transaction(
      async (tx: any) => {
        const writer = new ArchiveWriter(tx, universe, targetUserId)
        const [linkedProfile] = await writer.withoutMissingLinks('user', [universe.profile])
        const profile = toColumns('user', linkedProfile!)

        let restoreLinks = async () => {}
        if (existingUser) {
          await lockUser(tx, targetUserId)
          restoreLinks = await this.clearAccount(tx, universe, targetUserId)
          for (const field of ACCOUNT_FIELDS) Reflect.deleteProperty(profile, field)
        }
        // Rooms that an earlier import left behind without anybody in them.
        const roomIds = (universe.ai?.rooms ?? []).map(({ id }: Row) => id)
        await tx.chatRoom.deleteMany({ where: { id: { in: roomIds }, users: { none: {} } } })

        const user = existingUser
          ? await tx.user.update({ where: { id: targetUserId }, data: profile })
          : await tx.user.create({ data: { ...profile, id: targetUserId } })
        await writer.write()
        await restoreLinks()
        return user
      },
      {
        // 1,800 recordings of an hour take longer than a minute.
        timeout: 30 * 60 * 1000
      }
    )

    if (targetUserId !== originalUserId && hasPrivateChatFiles()) {
      await this.importChatFiles(universe, originalUserId, targetUserId)
    }
    return user
  }

  /**
   * Deletes what the archive replaces. The account itself stays, because teams, coaching
   * relationships and connected apps of other people would go with it. Returns what links the
   * restored rows again to rows that stay.
   */
  private async clearAccount(tx: any, universe: any, userId: string) {
    const ofOthers = { userId: { not: userId } }
    // The athlete's own stay as well when the archive is from before favorites were exported.
    const favorites: Row[] = await tx.favoriteTrainingPlan.findMany({
      where: { ...(universe.plans?.favoritePlans && ofOthers), plan: { userId } }
    })
    // The same for the events of goals.
    const goals: Row[] = (universe.plans?.goals ?? []).filter(({ events }: Row) => !events)
    if (goals.length > 0) {
      const linked: Row[] = await tx.goal.findMany({
        where: { userId, events: { some: {} } },
        select: { id: true, events: { select: { id: true } } }
      })
      const eventsByGoal = new Map(linked.map(({ id, events }) => [id, events]))
      for (const goal of goals) goal.events = eventsByGoal.get(goal.id)
    }
    const derivedPlans: Row[] = await tx.trainingPlan.findMany({
      where: { ...ofOthers, template: { userId } },
      select: { id: true, fromTemplateId: true, updatedAt: true }
    })
    const reports: Row[] = await tx.bugReport.findMany({
      where: { userId, chatRoomId: { not: null } },
      select: { id: true, chatRoomId: true, updatedAt: true }
    })

    for (const [model, rows] of ownTables(universe)) {
      // An archive from before a table was exported says nothing about its rows.
      if (rows) await tx[model].deleteMany({ where: { [OWNER_COLUMN[model] ?? 'userId']: userId } })
    }
    if (universe.ai?.rooms) {
      await tx.chatRoom.deleteMany({ where: { users: { some: { userId }, every: { userId } } } })
    }

    return async () => {
      const planIds = new Set((universe.plans?.trainingPlans ?? []).map(({ id }: Row) => id))
      const roomIds = new Set((universe.ai?.rooms ?? []).map(({ id }: Row) => id))
      await tx.favoriteTrainingPlan.createMany({
        data: favorites.filter(({ planId }) => planIds.has(planId)),
        skipDuplicates: true
      })
      for (const { id, ...link } of derivedPlans) {
        if (planIds.has(link.fromTemplateId)) {
          await tx.trainingPlan.update({ where: { id }, data: link })
        }
      }
      for (const { id, ...link } of reports) {
        if (roomIds.has(link.chatRoomId)) await tx.bugReport.update({ where: { id }, data: link })
      }
    }
  }

  /** Files belong to the account in their address, so a copy of the account needs its own. */
  private async importChatFiles(universe: any, fromUserId: string, toUserId: string) {
    const messages = (universe.ai?.rooms ?? []).flatMap((room: any) => room.messages ?? [])
    for (const { id, files } of messages) {
      if (!Array.isArray(files) || files.length === 0) continue
      const copied = await copyChatFiles(files, fromUserId, toUserId)
      await this.prisma.chatMessage.update({ where: { id }, data: { files: copied } })
    }
  }

  /**
   * Recursively replaces all occurrences of oldId with newId in the object.
   */
  private remapUserIds(obj: any, oldId: string, newId: string): any {
    if (Array.isArray(obj)) {
      return obj.map((item) => this.remapUserIds(item, oldId, newId))
    } else if (obj !== null && typeof obj === 'object') {
      const newObj: any = {}
      for (const key in obj) {
        if (
          obj[key] === oldId &&
          (key === 'userId' || key === 'id' || key === 'ownerId' || key === 'senderId')
        ) {
          newObj[key] = newId
        } else if (key === 'externalId' && obj[key] === `default_${oldId}`) {
          // The default sport profile has the user in its external id.
          newObj[key] = `default_${newId}`
        } else {
          newObj[key] = this.remapUserIds(obj[key], oldId, newId)
        }
      }
      return newObj
    }
    return obj
  }

  /**
   * Removes sensitive production-only data.
   */
  private sanitize(data: any) {
    const universe = JSON.parse(JSON.stringify(data)) // Deep clone

    // Strip Stripe info
    if (universe.profile) {
      delete universe.profile.stripeCustomerId
      delete universe.profile.stripeSubscriptionId
      delete universe.profile.subscriptionStatus
      delete universe.profile.subscriptionTier
    }

    return universe
  }
}
