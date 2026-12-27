import { PrismaClient } from '@prisma/client'
import { attachStreamsToWorkouts } from '../repositories/workoutStreamRepository'

// Small enough to keep one batch with its streams or files in memory.
const WORKOUT_BATCH_SIZE = 50
const FIT_FILE_BATCH_SIZE = 5
// A turn carries its events and tool calls with it.
const TURN_BATCH_SIZE = 50
// Rows that carry whole JSON documents or message bodies.
const DOCUMENT_BATCH_SIZE = 100
const ROW_BATCH_SIZE = 500

/** Reads the rows in id order, `size` at a time. */
async function* readBatches(model: any, args: { where: object; include?: object }, size: number) {
  let lastId: string | undefined
  while (true) {
    const rows: Array<{ id: string }> = await model.findMany({
      ...args,
      where: lastId ? { ...args.where, id: { gt: lastId } } : args.where,
      orderBy: { id: 'asc' },
      take: size
    })
    if (rows.length > 0) yield rows
    if (rows.length < size) return
    lastId = rows[rows.length - 1]!.id
  }
}

/** Reads the batched lists of a section, and of their rows, into arrays. */
async function readAll(section: unknown): Promise<unknown> {
  if (!section || typeof section !== 'object') return section
  for (const [key, value] of Object.entries(section)) {
    if (value && typeof value === 'object' && Symbol.asyncIterator in value) {
      const rows: unknown[] = []
      for await (const batch of value as AsyncIterable<unknown[]>) {
        for (const row of batch) rows.push(await readAll(row))
      }
      ;(section as Record<string, unknown>)[key] = rows
    }
  }
  return section
}

/**
 * UserUniverseCollector:
 * Gathers all data records for a single user from the database.
 * This is used for both CLI-based prod-to-local migration and
 * user-facing GDPR-compliant exports.
 */
export class UserUniverseCollector {
  constructor(
    private prisma: any,
    private userId: string
  ) {}

  exportSections() {
    return [
      {
        key: 'metadata',
        collect: async () => ({
          userId: this.userId,
          exportedAt: new Date().toISOString(),
          version: '1.0.0'
        })
      },
      { key: 'profile', collect: () => this.collectProfile() },
      { key: 'plans', collect: () => this.collectPlans() },
      { key: 'activities', collect: () => this.collectActivities() },
      { key: 'health', collect: () => this.collectHealth() },
      { key: 'nutrition', collect: () => this.collectNutrition() },
      { key: 'ai', collect: () => this.collectAI() },
      { key: 'system', collect: () => this.collectSystem() }
    ]
  }

  /**
   * Bundles the entire user universe into a structured object.
   */
  async bundle() {
    const bundle: Record<string, unknown> = {}

    for (const section of this.exportSections()) {
      bundle[section.key] = await readAll(await section.collect())
    }

    return bundle
  }

  /** The athlete's own rows of a table, read while the export is written. */
  private rows(model: string, size = ROW_BATCH_SIZE, include?: object) {
    return readBatches(this.prisma[model], { where: { userId: this.userId }, include }, size)
  }

  async collectProfile() {
    const user = await this.prisma.user.findUnique({
      where: { id: this.userId },
      include: {
        nutritionSettings: true,
        emailPreferences: true,
        trainingAvailability: true,
        sportSettings: true
      }
    })
    return user
  }

  async collectPlans() {
    return {
      goals: await this.prisma.goal.findMany({ where: { userId: this.userId } }),
      events: await this.prisma.event.findMany({ where: { userId: this.userId } }),
      trainingPlans: await this.prisma.trainingPlan.findMany({
        where: { userId: this.userId },
        include: {
          blocks: {
            include: {
              weeks: true
            }
          },
          sampleWeeks: true
        }
      }),
      planFolders: await this.prisma.trainingPlanFolder.findMany({
        where: { userId: this.userId }
      }),
      favoritePlans: await this.prisma.favoriteTrainingPlan.findMany({
        where: { userId: this.userId }
      }),
      weeklyTrainingPlans: this.rows('weeklyTrainingPlan', DOCUMENT_BATCH_SIZE)
    }
  }

  private async *workoutBatches() {
    // Duplicates come last: an import needs the workout they point to first.
    for (const isDuplicate of [false, true]) {
      const batches = readBatches(
        this.prisma.workout,
        {
          where: { userId: this.userId, isDuplicate },
          include: { exercises: { include: { sets: true } }, planAdherence: true }
        },
        WORKOUT_BATCH_SIZE
      )
      // A full-fidelity GDPR/migration export, so no `fields` option: every stream column,
      // including the JSON blobs, must round-trip intact.
      for await (const workouts of batches) yield await attachStreamsToWorkouts(workouts)
    }
  }

  async collectActivities() {
    return {
      workouts: this.workoutBatches(),
      workoutTemplates: this.rows('workoutTemplate', DOCUMENT_BATCH_SIZE),
      workoutTemplateFolders: this.rows('workoutTemplateFolder'),
      calendarNotes: this.rows('calendarNote', DOCUMENT_BATCH_SIZE),
      fitFiles: this.rows('fitFile', FIT_FILE_BATCH_SIZE),
      plannedWorkouts: this.rows('plannedWorkout', DOCUMENT_BATCH_SIZE, { publishTargets: true }),
      metricHistory: this.rows('metricHistory'),
      personalBests: await this.prisma.personalBest.findMany({ where: { userId: this.userId } })
    }
  }

  async collectHealth() {
    return {
      wellness: this.rows('wellness', DOCUMENT_BATCH_SIZE),
      dailyMetrics: this.rows('dailyMetric'),
      dailyCheckins: this.rows('dailyCheckin', DOCUMENT_BATCH_SIZE),
      bodyMeasurementEntries: this.rows('bodyMeasurementEntry'),
      journeyEvents: this.rows('athleteJourneyEvent')
    }
  }

  async collectNutrition() {
    return {
      nutrition: this.rows('nutrition', DOCUMENT_BATCH_SIZE),
      nutritionPlans: this.rows('nutritionPlan', DOCUMENT_BATCH_SIZE, { meals: true }),
      nutritionRecommendations: this.rows('nutritionRecommendation', DOCUMENT_BATCH_SIZE)
    }
  }

  /** The rooms the athlete is in, each with its messages and turns still to be read. */
  private async *roomBatches() {
    const batches = readBatches(
      this.prisma.chatRoom,
      { where: { users: { some: { userId: this.userId } } } },
      ROW_BATCH_SIZE
    )
    for await (const rooms of batches) {
      yield rooms.map((room) => ({
        ...room,
        messages: readBatches(
          this.prisma.chatMessage,
          { where: { roomId: room.id } },
          DOCUMENT_BATCH_SIZE
        ),
        turns: readBatches(
          this.prisma.chatTurn,
          { where: { roomId: room.id }, include: { events: true, toolExecutions: true } },
          TURN_BATCH_SIZE
        )
      }))
    }
  }

  async collectAI() {
    // Every scope and status: global memories have no room to be exported with.
    const memories = await this.prisma.userMemory.findMany({
      where: { userId: this.userId }
    })

    return {
      rooms: this.roomBatches(),
      recommendations: this.rows('recommendation', DOCUMENT_BATCH_SIZE),
      activityRecommendations: this.rows('activityRecommendation', DOCUMENT_BATCH_SIZE),
      reports: this.rows('report', DOCUMENT_BATCH_SIZE, { workouts: true, nutrition: true }),
      planProposals: this.rows('planProposal', DOCUMENT_BATCH_SIZE),
      scoreTrendExplanations: this.rows('scoreTrendExplanation', DOCUMENT_BATCH_SIZE),
      llmUsage: this.rows('llmUsage'),
      memories
    }
  }

  async collectSystem() {
    const integrations = await this.prisma.integration.findMany({ where: { userId: this.userId } })
    const shareTokens = await this.prisma.shareToken.findMany({ where: { userId: this.userId } })
    return {
      // Describes each connection without the credentials it signs in with. Yazio keeps the
      // athlete's username and password in the token columns.
      integrations: integrations.map(
        ({ accessToken, refreshToken, ...connection }: Record<string, unknown>) =>
          connection.provider === 'yazio' ? { ...connection, username: accessToken } : connection
      ),
      // The token is what opens the link.
      shareTokens: shareTokens.map(({ token, ...share }: Record<string, unknown>) => share),
      // Tickets and contact form messages, as the athlete sees them: without the staff's triage
      // data and internal notes.
      bugReports: await this.prisma.bugReport.findMany({
        where: { userId: this.userId },
        omit: { metadata: true },
        include: {
          comments: {
            where: { type: 'MESSAGE' },
            select: { id: true, content: true, isAdmin: true, createdAt: true, updatedAt: true },
            orderBy: { createdAt: 'asc' }
          }
        }
      }),
      supportMessages: await this.prisma.supportMessage.findMany({
        where: { userId: this.userId },
        omit: { autotaskTicketId: true, autotaskTicketNumber: true }
      }),
      notifications: this.rows('userNotification'),
      syncQueue: this.rows('syncQueue', DOCUMENT_BATCH_SIZE),
      auditLogs: this.rows('auditLog')
    }
  }
}
