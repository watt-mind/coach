import { PrismaClient } from '@prisma/client'
import { v4 as uuidv4 } from 'uuid'
import { copyChatFiles, hasPrivateChatFiles } from '../../utils/chat-files'
import { isCanonicalStructuredWorkout } from '../../../shared/structured-workout-contract'
import { buildLegacyAdapterWriteData } from '../../utils/canonical-planned-workout-write'

/**
 * UserUniverseImporter:
 * Injects a gathered user universe into the database.
 * Handles topological sorting of records to satisfy foreign key constraints.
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
    let targetUserId = originalUserId

    if (emailOverride) {
      universe.profile.email = emailOverride
      // If email is overridden, we likely want a new ID too to avoid collisions
      // if the original ID already exists locally under a different email.
      const existingById = await this.prisma.user.findUnique({ where: { id: originalUserId } })
      if (existingById) {
        targetUserId = uuidv4()
        console.log(
          `ID collision detected. Remapping user ID from ${originalUserId} to ${targetUserId}`
        )
        universe = this.remapUserIds(universe, originalUserId, targetUserId)
      }
    }

    const email = universe.profile.email

    const user = await this.prisma.$transaction(
      async (tx: any) => {
        // 1. Handle existing user by email
        const existingUser = await tx.user.findUnique({ where: { email } })
        if (existingUser) {
          if (clearExisting) {
            // Cascading delete is handled by Prisma schema (onDelete: Cascade)
            await tx.user.delete({ where: { id: existingUser.id } })
          } else {
            throw new Error(`User with email ${email} already exists. Use --clear to replace.`)
          }
        }

        // 2. Level 0: Core User
        const user = await tx.user.create({
          data: {
            ...this.stripRelations(universe.profile),
            id: targetUserId
          }
        })

        // 3. Level 1: User-owned settings and independent parents
        await this.importProfileRelations(tx, universe)
        await this.importGoals(tx, universe)
        await this.importIntegrations(tx, universe)
        await this.importChatRooms(tx, universe)

        // 4. Level 2: Plans and primary data
        await this.importTrainingPlans(tx, universe)
        await this.importWellness(tx, universe)
        await this.importNutrition(tx, universe)
        await this.importEvents(tx, universe)

        // 5. Level 3: Activities (Workouts & PlannedWorkouts)
        await this.importPlannedWorkouts(tx, universe)
        await this.importWorkouts(tx, universe)
        await this.importActivityHistory(tx, universe.activities)

        // 6. Level 4: Reports & Recommendations
        await this.importAIOutputs(tx, universe)

        return user
      },
      {
        timeout: 60000 // Extend timeout for large imports
      }
    )

    if (targetUserId !== originalUserId && hasPrivateChatFiles()) {
      await this.importChatFiles(universe, originalUserId, targetUserId)
    }
    return user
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

    // Strip integration tokens (optional, but safer)
    if (universe.instructions?.integrations) {
      universe.instructions.integrations.forEach((i: any) => {
        i.accessToken = 'REDACTED_LOCAL'
        i.refreshToken = 'REDACTED_LOCAL'
      })
    }

    return universe
  }

  private stripRelations(obj: any) {
    const copy = { ...obj } as Record<string, any>
    // Remove common relation fields that Prisma might include in a 'findUnique' with include
    const relations = [
      'nutritionSettings',
      'emailPreferences',
      'trainingAvailability',
      'sportSettings',
      'accounts',
      'activityRecommendations',
      'apiKeys',
      'auditLogs',
      'calendarNotes',
      'chatParticipations',
      'chatTurns',
      'invites',
      'coaches',
      'athletes',
      'dailyCheckins',
      'dailyMetrics',
      'events',
      'fitFiles',
      'goals',
      'integrations',
      'llmUsage',
      'nutrition',
      'oauthApps',
      'oauthCodes',
      'oauthConsents',
      'oauthTokens',
      'plannedWorkouts',
      'recommendations',
      'reports',
      'reportTemplates',
      'scoreTrendExplanations',
      'sessions',
      'shareTokens',
      'sportSettings',
      'supportMessages',
      'bugReports',
      'notifications',
      'syncQueue',
      'trainingAvailability',
      'trainingPlans',
      'weeklyTrainingPlans',
      'wellness',
      'workouts',
      'metricHistory',
      'bodyMeasurementEntries',
      'personalBests',
      'journeyEvents',
      'nutritionSettings',
      'nutritionRecommendations',
      'nutritionPlans'
    ]
    for (const relation of relations) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete copy[relation]
    }
    return copy
  }

  private async importProfileRelations(tx: any, universe: any) {
    const { profile } = universe
    if (profile.nutritionSettings)
      await tx.userNutritionSettings.create({ data: profile.nutritionSettings })
    if (profile.emailPreferences) {
      for (const pref of profile.emailPreferences) {
        await tx.emailPreference.create({ data: pref })
      }
    }
    if (profile.trainingAvailability) {
      for (const avail of profile.trainingAvailability) {
        await tx.trainingAvailability.create({ data: avail })
      }
    }
    if (profile.sportSettings) {
      for (const sport of profile.sportSettings) {
        await tx.sportSettings.create({ data: sport })
      }
    }
  }

  private async importGoals(tx: any, universe: any) {
    if (universe.plans?.goals) {
      for (const goal of universe.plans.goals) {
        await tx.goal.create({ data: goal })
      }
    }
  }

  private async importIntegrations(tx: any, universe: any) {
    if (universe.instructions?.integrations) {
      for (const integration of universe.instructions.integrations) {
        await tx.integration.create({ data: integration })
      }
    }
  }

  private async importChatRooms(tx: any, universe: any) {
    if (universe.ai?.rooms) {
      for (const room of universe.ai.rooms) {
        const { messages, turns, users, ...roomData } = room
        await tx.chatRoom.create({ data: roomData })

        // Add user as participant
        await tx.chatParticipant.create({
          data: { userId: universe.profile.id, roomId: room.id }
        })

        // Import Turns and Messages
        if (turns) {
          for (const turn of turns) {
            const { events, toolExecutions, ...turnData } = turn
            await tx.chatTurn.create({ data: turnData })
            if (events) {
              for (const event of events) await tx.chatTurnEvent.create({ data: event })
            }
            if (toolExecutions) {
              for (const exec of toolExecutions)
                await tx.chatTurnToolExecution.create({ data: exec })
            }
          }
        }

        if (messages) {
          for (const msg of messages) {
            await tx.chatMessage.create({ data: msg })
          }
        }
      }
    }
  }

  private async importTrainingPlans(tx: any, universe: any) {
    // Folders first, nested ones after all of them exist.
    const folders = universe.plans?.planFolders ?? []
    for (const folder of folders) {
      await tx.trainingPlanFolder.create({ data: { ...folder, parentId: null } })
    }
    for (const { id, parentId, updatedAt } of folders) {
      if (parentId) {
        await tx.trainingPlanFolder.update({ where: { id }, data: { parentId, updatedAt } })
      }
    }
    if (universe.plans?.trainingPlans) {
      for (const plan of universe.plans.trainingPlans) {
        const { blocks, sampleWeeks, ...planData } = plan
        await tx.trainingPlan.create({ data: this.stripRelations(planData) })
        if (blocks) {
          for (const block of blocks) {
            const { weeks, ...blockData } = block
            await tx.trainingBlock.create({ data: this.stripRelations(blockData) })
            if (weeks) {
              for (const week of weeks) {
                await tx.trainingWeek.create({ data: this.stripRelations(week) })
              }
            }
          }
        }
        for (const sample of sampleWeeks ?? []) {
          await tx.trainingPlanPublicSampleWeek.create({ data: sample })
        }
      }
    }
    // A favorite can be another athlete's plan, which the export does not hold.
    const planIds = new Set((universe.plans?.trainingPlans ?? []).map((plan: any) => plan.id))
    for (const favorite of universe.plans?.favoritePlans ?? []) {
      if (planIds.has(favorite.planId)) await tx.favoriteTrainingPlan.create({ data: favorite })
    }
    if (universe.plans?.weeklyTrainingPlans) {
      for (const plan of universe.plans.weeklyTrainingPlans) {
        await tx.weeklyTrainingPlan.create({ data: plan })
      }
    }
  }

  private async importWellness(tx: any, universe: any) {
    if (universe.health?.wellness) {
      for (const w of universe.health.wellness) await tx.wellness.create({ data: w })
    }
    if (universe.health?.dailyMetrics) {
      for (const m of universe.health.dailyMetrics) await tx.dailyMetric.create({ data: m })
    }
    if (universe.health?.dailyCheckins) {
      for (const c of universe.health.dailyCheckins) await tx.dailyCheckin.create({ data: c })
    }
    if (universe.health?.bodyMeasurementEntries) {
      for (const b of universe.health.bodyMeasurementEntries)
        await tx.bodyMeasurementEntry.create({ data: b })
    }
    if (universe.health?.journeyEvents) {
      for (const j of universe.health.journeyEvents)
        await tx.athleteJourneyEvent.create({ data: j })
    }
  }

  private async importNutrition(tx: any, universe: any) {
    if (universe.nutrition?.nutrition) {
      for (const n of universe.nutrition.nutrition) await tx.nutrition.create({ data: n })
    }
    if (universe.nutrition?.nutritionPlans) {
      for (const p of universe.nutrition.nutritionPlans) {
        const { meals, ...planData } = p
        await tx.nutritionPlan.create({ data: planData })
        if (meals) {
          for (const m of meals) await tx.nutritionPlanMeal.create({ data: m })
        }
      }
    }
  }

  private async importEvents(tx: any, universe: any) {
    if (universe.plans?.events) {
      for (const event of universe.plans.events) await tx.event.create({ data: event })
    }
  }

  private async importPlannedWorkouts(tx: any, universe: any) {
    if (universe.activities?.plannedWorkouts) {
      for (const pw of universe.activities.plannedWorkouts) {
        const { publishTargets, ...pwData } = pw
        if (pwData.structuredWorkout && !isCanonicalStructuredWorkout(pwData.structuredWorkout)) {
          const legacyWrite = buildLegacyAdapterWriteData({
            structure: pwData.structuredWorkout,
            preservePlannedDuration: pwData.durationSec
          })
          Object.assign(pwData, legacyWrite.data)
        }
        await tx.plannedWorkout.create({ data: pwData })
        if (publishTargets) {
          for (const t of publishTargets) await tx.plannedWorkoutPublishTarget.create({ data: t })
        }
      }
    }
  }

  private async importWorkouts(tx: any, universe: any) {
    if (universe.activities?.workouts) {
      for (const w of universe.activities.workouts) {
        const { exercises, streams, planAdherence, ...workoutData } = w
        await tx.workout.create({ data: this.stripRelations(workoutData) })

        if (streams) await tx.workoutStream.create({ data: streams })
        if (planAdherence) await tx.planAdherence.create({ data: planAdherence })

        if (exercises) {
          for (const ex of exercises) {
            const { sets, ...exData } = ex
            await tx.workoutExercise.create({ data: exData })
            if (sets) {
              for (const s of sets) await tx.workoutSet.create({ data: s })
            }
          }
        }
      }
    }

    // Blobs
    if (universe.activities?.fitFiles) {
      for (const { fileData, ...file } of universe.activities.fitFiles) {
        // Streamed exports use Buffer JSON. Older CLI exports stringify Uint8Array as indexed keys.
        const bytes = fileData.type === 'Buffer' ? fileData.data : Object.values(fileData)
        if (
          !Array.isArray(bytes) ||
          !bytes.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
        )
          throw new Error('Invalid FIT file bytes')
        await tx.fitFile.create({ data: { ...file, fileData: Buffer.from(bytes) } })
      }
    }
  }

  private async importActivityHistory(tx: any, activities: any) {
    // UUID order can put a child before its parent.
    const folders = activities?.workoutTemplateFolders ?? []
    if (folders.length) {
      await tx.workoutTemplateFolder.createMany({
        data: folders.map((folder: any) => ({ ...folder, parentId: null }))
      })
      for (const { id, parentId } of folders) {
        if (parentId) await tx.workoutTemplateFolder.update({ where: { id }, data: { parentId } })
      }
    }
    if (activities?.workoutTemplates?.length)
      await tx.workoutTemplate.createMany({ data: activities.workoutTemplates })
    if (activities?.calendarNotes?.length)
      await tx.calendarNote.createMany({ data: activities.calendarNotes })
    if (activities?.personalBests?.length)
      await tx.personalBest.createMany({ data: activities.personalBests })
    if (activities?.metricHistory?.length)
      await tx.metricHistory.createMany({ data: activities.metricHistory })
  }

  private async importAIOutputs(tx: any, universe: any) {
    const { ai } = universe
    if (ai?.recommendations) {
      for (const r of ai.recommendations) await tx.recommendation.create({ data: r })
    }
    if (ai?.activityRecommendations) {
      for (const ar of ai.activityRecommendations)
        await tx.activityRecommendation.create({ data: ar })
    }
    if (ai?.reports) {
      for (const { workouts, nutrition, ...report } of ai.reports) {
        await tx.report.create({ data: report })
        if (workouts?.length) await tx.reportWorkout.createMany({ data: workouts })
        if (nutrition?.length) await tx.reportNutrition.createMany({ data: nutrition })
      }
    }
    if (ai?.memories?.length) await tx.userMemory.createMany({ data: ai.memories })
    if (ai?.scoreTrendExplanations?.length)
      await tx.scoreTrendExplanation.createMany({ data: ai.scoreTrendExplanations })
    if (ai?.llmUsage) {
      for (const usage of ai.llmUsage) await tx.llmUsage.create({ data: usage })
    }
  }
}
