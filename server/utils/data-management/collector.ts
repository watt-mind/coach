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
async function* readBatches(
  model: any,
  args: { where: object; include?: object; omit?: object },
  size: number
) {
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

// The code in the address opens the page to anybody.
const WITHOUT_LINK = { shareToken: true }

const NOT_INCLUDED = [
  'The contents of files attached to chats. The messages keep their addresses.',
  'Passwords, keys, tokens, invitation codes and the addresses of share links.',
  'What other people wrote in a shared chat, and answers not linked to your messages there.',
  'Who your coaches, athletes and team members are.',
  'The text of emails sent to you. The list of emails is included.',
  'Technical logs of the messages that connected services send to our servers.'
]

/** What staff did to the account, without who they are and where they were. */
function withoutOtherPeople({ ...entry }: Record<string, any>) {
  if (entry.action === 'REFERRAL_ATTRIBUTED') {
    // The person who invited the athlete, and the code of that person.
    const { referrer_user_id: _referrer, code: _code, ...metadata } = entry.metadata ?? {}
    entry.metadata = metadata
  }
  const isAdminAction = /^admin/i.test(entry.action ?? '')
  if (!isAdminAction && !entry.metadata?.impersonation) return entry
  const { ipAddress, userAgent, metadata, ...rest } = entry
  return isAdminAction ? rest : { ...rest, metadata: { ...metadata, impersonation: true } }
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
          version: '1.0.0',
          notIncluded: NOT_INCLUDED
        })
      },
      { key: 'profile', collect: () => this.collectProfile() },
      { key: 'plans', collect: () => this.collectPlans() },
      { key: 'activities', collect: () => this.collectActivities() },
      { key: 'health', collect: () => this.collectHealth() },
      { key: 'nutrition', collect: () => this.collectNutrition() },
      { key: 'ai', collect: () => this.collectAI() },
      { key: 'dashboards', collect: () => this.collectDashboards() },
      { key: 'system', collect: () => this.collectSystem() },
      { key: 'account', collect: () => this.collectAccount() }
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
  private rows(model: string, size = ROW_BATCH_SIZE, include?: object, omit?: object) {
    return readBatches(this.prisma[model], { where: { userId: this.userId }, include, omit }, size)
  }

  async collectProfile() {
    const user = await this.prisma.user.findUnique({
      where: { id: this.userId },
      omit: { referredByUserId: true },
      include: {
        nutritionSettings: true,
        mobilePushPreference: true,
        emailPreferences: true,
        trainingAvailability: true,
        sportSettings: true
      }
    })
    return user
  }

  async collectPlans() {
    return {
      goals: await this.prisma.goal.findMany({
        where: { userId: this.userId },
        include: { events: { select: { id: true } } }
      }),
      events: await this.prisma.event.findMany({
        where: { userId: this.userId },
        include: { course: true }
      }),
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
    // Primary workouts and duplicates in one pass: a workout that changes between two would be in the
    // export twice or not at all.
    const batches = readBatches(
      this.prisma.workout,
      {
        where: { userId: this.userId },
        include: {
          exercises: { include: { sets: true, exercise: true } },
          planAdherence: true
        },
        omit: WITHOUT_LINK
      },
      WORKOUT_BATCH_SIZE
    )
    // A full-fidelity GDPR/migration export, so no `fields` option: every stream column,
    // including the JSON blobs, must round-trip intact. A broken download is better than one
    // that looks complete without the recordings.
    for await (const workouts of batches) {
      yield await attachStreamsToWorkouts(workouts, {
        throwOnFailure: true,
        includeMetadataOnly: true
      })
    }
  }

  async collectActivities() {
    return {
      workouts: this.workoutBatches(),
      workoutTemplates: this.rows('workoutTemplate', DOCUMENT_BATCH_SIZE),
      workoutTemplateFolders: this.rows('workoutTemplateFolder'),
      calendarNotes: this.rows('calendarNote', DOCUMENT_BATCH_SIZE),
      fitFiles: this.rows('fitFile', FIT_FILE_BATCH_SIZE),
      strengthExercises: await this.prisma.strengthExerciseLibraryItem.findMany({
        where: { userId: this.userId }
      }),
      plannedWorkouts: this.rows(
        'plannedWorkout',
        DOCUMENT_BATCH_SIZE,
        { publishTargets: true, structureGenerationRuns: true },
        WITHOUT_LINK
      ),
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

  /**
   * The rooms the athlete is in, each with its messages and turns still to be read. Of a room with
   * other people, only what the athlete wrote and the answers to that.
   */
  private async *roomBatches() {
    const batches = readBatches(
      this.prisma.chatRoom,
      { where: { users: { some: { userId: this.userId } } }, include: { users: true } },
      ROW_BATCH_SIZE
    )
    for await (const rooms of batches) {
      yield rooms.map(({ users = [], ...room }: { id: string; users?: any[] }) => {
        const { userId } = this
        const isShared = users.some((user) => user.userId !== userId)
        const ownMessages = { OR: [{ senderId: userId }, { turn: { userId } }] }
        return {
          ...room,
          lastSeen: users.find((user) => user.userId === userId)?.lastSeen,
          messages: readBatches(
            this.prisma.chatMessage,
            { where: { roomId: room.id, ...(isShared && ownMessages) } },
            DOCUMENT_BATCH_SIZE
          ),
          turns: readBatches(
            this.prisma.chatTurn,
            {
              where: { roomId: room.id, ...(isShared && { userId }) },
              include: { events: true, toolExecutions: true }
            },
            TURN_BATCH_SIZE
          )
        }
      })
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
      reportTemplates: this.rows('reportTemplate', DOCUMENT_BATCH_SIZE),
      llmUsage: this.rows('llmUsage'),
      memories
    }
  }

  async collectDashboards() {
    const where = { ownerId: this.userId }
    return {
      dashboards: await this.prisma.dashboard.findMany({ where }),
      widgets: await this.prisma.widget.findMany({ where }),
      customFieldDefinitions: await this.prisma.customFieldDefinition.findMany({ where })
    }
  }

  /**
   * Sign-in, access, membership and billing records. The columns are named one by one, so that a
   * secret or somebody else's id cannot get in with a new column.
   */
  async collectAccount() {
    const { userId } = this
    const find = (model: string, where: object, columns: string[], relations?: object) =>
      this.prisma[model].findMany({
        where,
        select: { ...Object.fromEntries(columns.map((column) => [column, true])), ...relations }
      })
    const relationship = ['status', 'permissions', 'createdAt', 'updatedAt']
    const invitation = ['status', 'expiresAt', 'createdAt']
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true }
    })

    return {
      signInMethods: await find('account', { userId }, ['provider', 'providerAccountId', 'type']),
      sessions: await find('session', { userId }, ['createdAt', 'updatedAt', 'expires']),
      apiKeys: await find('apiKey', { userId }, ['name', 'lastUsedAt', 'expiresAt', 'createdAt']),
      connectedApps: await find('oAuthConsent', { userId }, ['scopes', 'createdAt', 'updatedAt'], {
        app: { select: { name: true } }
      }),
      appAccess: await find(
        'oAuthToken',
        { userId },
        ['scopes', 'createdAt', 'lastUsedAt', 'lastIp'],
        { app: { select: { name: true } } }
      ),
      developerApps: await find('oAuthApp', { ownerId: userId }, [
        'name',
        'description',
        'homepageUrl',
        'logoUrl',
        'clientId',
        'redirectUris',
        'isPublic',
        'createdAt'
      ]),
      appToolCalls: this.rows('mcpToolExecution', ROW_BATCH_SIZE, undefined, { tokenId: true }),
      mobileDevices: await find('mobilePushDevice', { userId }, [
        'platform',
        'appVersion',
        'createdAt',
        'updatedAt'
      ]),
      coaches: await find('coachingRelationship', { athleteId: userId }, relationship),
      athletes: await find('coachingRelationship', { coachId: userId }, relationship),
      coachingRequests: await find('coachingRequest', { athleteId: userId }, [
        'status',
        'source',
        'answers',
        'athleteSnapshot',
        'reviewedAt',
        'createdAt'
      ]),
      coachInvitations: await find('coachingInvite', { athleteId: userId }, invitation),
      athleteInvitations: await find('coachAthleteInvite', { coachId: userId }, invitation),
      teamInvitations: await find('teamInvite', { invitedById: userId }, invitation),
      ownedTeams: await find('team', { ownerId: userId }, ['name', 'description', 'createdAt']),
      teamMemberships: await find('teamMember', { userId }, ['role', 'status', 'createdAt'], {
        team: { select: { name: true } }
      }),
      athleteGroups: await find('athleteGroup', { coachId: userId }, [
        'name',
        'description',
        'createdAt'
      ]),
      subscriptions: await find('providerSubscription', { userId }, [
        'provider',
        'productId',
        'tier',
        'status',
        'entitlementEnd',
        'autoRenew',
        'createdAt',
        'updatedAt'
      ]),
      subscriptionEvents: await find('subscriptionLifecycleEvent', { userId }, [
        'provider',
        'eventType',
        'eventAt'
      ]),
      partnerOffers: await find(
        'partnerCampaignRedemption',
        { userId },
        ['grantedTier', 'startsAt', 'endsAt', 'redeemedAt'],
        { campaign: { select: { partnerName: true, campaignName: true } } }
      ),
      referrals: await find('referral', { referrerUserId: userId }, ['status', 'attributedAt']),
      reachedLimits: this.rows('quotaDenial'),
      dismissedMessages: await find('userSystemMessageDismissal', { userId }, ['dismissedAt'], {
        systemMessage: { select: { title: true } }
      }),
      emails: await find('emailDelivery', { userId }, [
        'templateKey',
        'audience',
        'status',
        'toEmail',
        'subject',
        'sentAt',
        'deliveredAt',
        'openedAt',
        'clickedAt',
        'createdAt'
      ]),
      emailBlocks: user
        ? await find('emailSuppression', { email: user.email }, [
            'reason',
            'source',
            'active',
            'createdAt'
          ])
        : []
    }
  }

  private async *auditLogBatches() {
    for await (const entries of this.rows('auditLog')) yield entries.map(withoutOtherPeople)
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
        omit: { metadata: true, reactions: true },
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
      garminSentWorkouts: this.rows('garminSentWorkout'),
      intervalsNutritionExports: this.rows('intervalsNutritionExport'),
      auditLogs: this.auditLogBatches()
    }
  }
}
