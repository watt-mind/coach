import { HEALTH_SAFETY_RULES } from '../server/utils/coach-safety'
import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import { describeTss, summarizeTss, WORKOUT_LOAD_SELECT } from '../shared/training-load'
import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import { describeGoalRaces, goalContextText, goalRaces } from '../server/utils/event-schedule'
import { formatAverageRecovery } from '../server/utils/average-recovery'
import { prisma } from '../server/utils/db'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { userReportsQueue } from './queues'
import {
  getUserTimezone,
  getUserLocalDate,
  getStartOfDaysAgoUTC,
  getEndOfDayUTC,
  formatStoredDay,
  formatUserDate,
  daysUntilStoredDay
} from '../server/utils/date'
import { getUserAiSettings } from '../server/utils/ai-user-settings'
import { filterGoalsForContext } from '../server/utils/goal-context'
import { loadGoalWeek } from '../server/utils/goal-live-values'
import {
  getGoalLiveMetric,
  getWeeklyMetric,
  resolveGoalCurrentValue
} from '../shared/goal-current-value'
import { getGoalProgress } from '../shared/goal-progress'
import { LBS_TO_KG } from '../server/utils/number'
import { formatPromptHeight } from '../server/utils/ai-prompt-format'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'
import { checkQuota } from '../server/utils/quotas/engine'
import { describeBySport } from '../server/utils/training-by-sport'
import { describeInterruptions, loadInterruptions } from '../server/utils/plans/interruptions'

// Goal review schema for structured JSON output
const goalReviewSchema = {
  type: 'object',
  properties: {
    type: {
      type: 'string',
      enum: ['goal_review'],
      description: 'Type of analysis'
    },
    generated_date: {
      type: 'string',
      description: 'Date review was generated'
    },
    overall_assessment: {
      type: 'object',
      description: "Overall assessment of the athlete's goal set",
      properties: {
        summary: {
          type: 'string',
          description: '2-3 sentence overall assessment'
        },
        goal_balance: {
          type: 'string',
          enum: ['well_balanced', 'needs_rebalancing', 'too_ambitious', 'too_conservative'],
          description: 'Balance of goal set'
        },
        alignment_with_profile: {
          type: 'string',
          enum: ['excellent', 'good', 'fair', 'poor'],
          description: 'How well goals align with athlete profile'
        },
        key_concerns: {
          type: 'array',
          items: { type: 'string' },
          description: 'Main concerns about current goals'
        }
      },
      required: ['summary', 'goal_balance', 'alignment_with_profile']
    },
    goal_reviews: {
      type: 'array',
      description: 'Individual reviews for each goal',
      items: {
        type: 'object',
        properties: {
          goalId: {
            type: 'string',
            description: 'ID of the goal being reviewed'
          },
          title: {
            type: 'string',
            description: 'Goal title'
          },
          assessment: {
            type: 'string',
            enum: [
              'realistic',
              'slightly_ambitious',
              'too_ambitious',
              'too_conservative',
              'needs_adjustment'
            ],
            description: 'Assessment of this specific goal'
          },
          rationale: {
            type: 'string',
            description: 'Why this assessment was given (2-3 sentences)'
          },
          progress_analysis: {
            type: 'string',
            description: 'Analysis of current progress toward goal'
          },
          recommendations: {
            type: 'array',
            items: { type: 'string' },
            description: 'Specific recommendations for this goal'
          },
          suggested_adjustments: {
            type: 'object',
            description: 'Suggested changes to goal parameters',
            properties: {
              targetValue: {
                type: 'number',
                description: 'Suggested new target value'
              },
              targetDate: {
                type: 'string',
                description: 'Suggested new target date'
              },
              priority: {
                type: 'string',
                enum: ['HIGH', 'MEDIUM', 'LOW'],
                description: 'Suggested priority change'
              },
              reasoningText: {
                type: 'string',
                description: 'Why these adjustments are recommended'
              }
            }
          },
          risks: {
            type: 'array',
            items: { type: 'string' },
            description: 'Potential risks with this goal'
          },
          support_needed: {
            type: 'array',
            items: { type: 'string' },
            description: 'What the athlete needs to achieve this goal'
          }
        },
        required: ['goalId', 'title', 'assessment', 'rationale']
      }
    },
    goal_conflicts: {
      type: 'array',
      description: 'Identified conflicts between goals',
      items: {
        type: 'object',
        properties: {
          goals: {
            type: 'array',
            items: { type: 'string' },
            description: 'Titles of conflicting goals'
          },
          conflict_type: {
            type: 'string',
            enum: [
              'direct_conflict',
              'resource_competition',
              'timeline_overlap',
              'recovery_concern'
            ],
            description: 'Type of conflict'
          },
          description: {
            type: 'string',
            description: 'Description of the conflict'
          },
          severity: {
            type: 'string',
            enum: ['critical', 'moderate', 'minor'],
            description: 'How serious this conflict is'
          },
          resolution_options: {
            type: 'array',
            items: { type: 'string' },
            description: 'Ways to resolve this conflict'
          }
        },
        required: ['goals', 'conflict_type', 'description', 'severity']
      }
    },
    missing_areas: {
      type: 'array',
      description: 'Important areas not covered by current goals',
      items: {
        type: 'object',
        properties: {
          area: {
            type: 'string',
            description: 'Area that needs attention'
          },
          importance: {
            type: 'string',
            enum: ['high', 'medium', 'low'],
            description: 'How important this area is'
          },
          suggestion: {
            type: 'string',
            description: 'What goal could address this area'
          }
        },
        required: ['area', 'importance', 'suggestion']
      }
    },
    action_plan: {
      type: 'object',
      description: 'Recommended next steps',
      properties: {
        immediate_actions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Actions to take right away'
        },
        goals_to_adjust: {
          type: 'array',
          items: { type: 'string' },
          description: 'Titles of the goals that should be modified (use Title, not UUID)'
        },
        goals_to_pause: {
          type: 'array',
          items: { type: 'string' },
          description: 'Titles of the goals that should be paused or archived (use Title, not UUID)'
        },
        new_goals_to_consider: {
          type: 'array',
          items: { type: 'string' },
          description: 'New goals to add'
        }
      },
      required: ['immediate_actions']
    }
  },
  required: ['type', 'generated_date', 'overall_assessment', 'goal_reviews']
}

export const reviewGoalsTask = task({
  id: 'review-goals',
  maxDuration: 300, // 5 minutes for AI processing
  queue: userReportsQueue,
  run: async (payload: { userId: string }) => {
    const { userId } = payload

    logger.log('Starting goals review', { userId })

    try {
      try {
        await checkQuota(userId, 'goal_review')
      } catch (quotaError: any) {
        if (quotaError.statusCode === 429) {
          logger.warn('Goal review quota exceeded', { userId })
          return { success: false, reason: 'QUOTA_EXCEEDED' }
        }
        throw quotaError
      }

      const timezone = await getUserTimezone(userId)
      const aiSettings = await getUserAiSettings(userId)
      const now = new Date()
      const todayEnd = getEndOfDayUTC(timezone, now)
      // Today is the last of the 30 days.
      const thirtyDaysAgo = getStartOfDaysAgoUTC(timezone, 29)

      logger.log('Fetching athlete data and goals for review', {
        timezone,
        aiModel: aiSettings.aiModelPreference,
        thirtyDaysAgo,
        todayEnd
      })

      // Fetch comprehensive data
      const [user, rawActiveGoals, recentWorkouts, recentWellness, athleteProfile, recentReports] =
        await Promise.all([
          prisma.user.findUnique({
            where: { id: userId },
            select: {
              ftp: true,
              weight: true,
              weightUnits: true,
              weightSourceMode: true,
              height: true,
              heightUnits: true,
              maxHr: true,
              dob: true,
              language: true,
              currentFitnessScore: true,
              recoveryCapacityScore: true,
              nutritionComplianceScore: true,
              trainingConsistencyScore: true,
              currentFitnessExplanation: true,
              recoveryCapacityExplanation: true,
              nutritionComplianceExplanation: true,
              trainingConsistencyExplanation: true
            }
          }),
          prisma.goal.findMany({
            where: {
              userId,
              status: 'ACTIVE'
            },
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              type: true,
              title: true,
              description: true,
              metric: true,
              currentValue: true,
              targetValue: true,
              startValue: true,
              targetDate: true,
              eventDate: true,
              priority: true,
              createdAt: true,
              aiContext: true,
              events: goalRaces(userId)
            }
          }),
          workoutRepository.getForUser(userId, {
            startDate: thirtyDaysAgo,
            endDate: todayEnd,
            orderBy: { date: 'desc' },
            includeDuplicates: false,
            select: {
              date: true,
              type: true,
              durationSec: true,
              ...WORKOUT_LOAD_SELECT,
              averageWatts: true,
              averageSpeed: true
            }
          }),
          wellnessRepository.getForUser(userId, {
            startDate: thirtyDaysAgo,
            endDate: todayEnd,
            limit: 30,
            orderBy: { date: 'desc' },
            select: {
              date: true,
              recoveryScore: true,
              hrv: true,
              sleepHours: true
            }
          }),
          prisma.report.findFirst({
            where: {
              userId,
              type: 'ATHLETE_PROFILE',
              status: 'COMPLETED'
            },
            orderBy: { createdAt: 'desc' },
            select: {
              analysisJson: true,
              createdAt: true
            }
          }),
          prisma.report.findMany({
            where: {
              userId,
              status: 'COMPLETED',
              createdAt: { gte: thirtyDaysAgo }
            },
            orderBy: { createdAt: 'desc' },
            take: 3,
            select: {
              type: true,
              analysisJson: true
            }
          })
        ])
      const activeGoals = filterGoalsForContext(rawActiveGoals, timezone, todayEnd)

      if (!user) {
        throw new Error('User not found')
      }

      if (activeGoals.length === 0) {
        // The goals can pass their date between the request and this run
        logger.warn('No current goals to review', { userId })
        return { success: false, reason: 'NO_ACTIVE_GOALS' }
      }

      logger.log('Data fetched for review', {
        goalsToReview: activeGoals.length,
        workouts: recentWorkouts.length,
        hasProfile: !!athleteProfile
      })

      const today = getUserLocalDate(timezone)
      const interruptions = await loadInterruptions(
        prisma,
        userId,
        new Date(today.getTime() - 29 * 86400000),
        today
      )

      // Calculate training metrics
      const avgWorkoutDuration =
        recentWorkouts.length > 0
          ? recentWorkouts.reduce((sum, w) => sum + w.durationSec, 0) / recentWorkouts.length / 60
          : 0

      const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(userId, {
        weight: user?.weight,
        weightSourceMode: user?.weightSourceMode,
        weightUnits: user?.weightUnits
      })

      const goalWeek = await loadGoalWeek(userId, activeGoals, timezone, now)

      // Format goals for review
      const goalsForReview = activeGoals
        .map((g) => {
          const daysToTarget = g.targetDate
            ? daysUntilStoredDay(new Date(g.targetDate), timezone)
            : null
          const daysActive = Math.ceil(
            (Date.now() - new Date(g.createdAt).getTime()) / (1000 * 60 * 60 * 24)
          )

          // The same value the goal card shows
          const effectiveCurrentValue = resolveGoalCurrentValue(g, {
            weight: effectiveWeight.value,
            ftp: user.ftp,
            week: goalWeek
          })

          const progressPct = getGoalProgress({ ...g, currentValue: effectiveCurrentValue })
          const isWeekly = getWeeklyMetric(g) !== null
          const currentValueSource = isWeekly
            ? 'completed this week, from Monday to now'
            : getGoalLiveMetric(g)
              ? 'from the latest profile data'
              : 'as last entered by the athlete, not measured since'

          return `
Goal ID: ${g.id}
Title: ${g.title}${describeGoalRaces(g, '\n', timezone)}
Type: ${g.type}
Description: ${g.description || 'N/A'}
Priority: ${g.priority}
Metric: ${g.metric || 'N/A'}
Start Value: ${isWeekly ? '0 (every week starts from zero)' : (g.startValue ?? 'N/A')}
Current Value: ${effectiveCurrentValue !== null ? `${effectiveCurrentValue} (${currentValueSource})` : 'N/A'}
Target Value: ${g.targetValue ?? 'N/A'}
Progress: ${progressPct !== null ? `${progressPct}%${isWeekly ? ' of this week, which may not be over yet' : ''}` : 'N/A'}
Target Date: ${g.targetDate ? formatStoredDay(g.targetDate, timezone) : 'N/A'}
Days to Target: ${daysToTarget !== null ? daysToTarget : 'N/A'}
Days Active: ${daysActive}
AI Context: ${goalContextText(g) || 'N/A'}`
        })
        .join('\n\n---\n\n')

      // Extract profile insights
      let profileInsights = ''
      if (athleteProfile) {
        const profile = athleteProfile.analysisJson as any
        profileInsights = `
ATHLETE PROFILE (from ${formatUserDate(athleteProfile.createdAt, timezone)}):
Executive Summary: ${profile?.executive_summary || 'N/A'}
Current Fitness: ${profile?.current_fitness?.status_label || 'N/A'}
Strengths: ${profile?.training_characteristics?.strengths?.join(', ') || 'N/A'}
Areas for Development: ${profile?.training_characteristics?.areas_for_development?.join(', ') || 'N/A'}
Current Focus: ${profile?.planning_context?.current_focus || 'N/A'}
Limitations: ${profile?.planning_context?.limitations?.join(', ') || 'N/A'}`
      }

      // Build comprehensive prompt
      const prompt = `You are a **${aiSettings.aiPersona}** expert endurance sports coach reviewing an athlete's current goals for rationality and achievability.
Adapt your review tone and feedback style to match your **${aiSettings.aiPersona}** persona.
Preferred Language: ${user.language || 'English'} (ALL analysis and text responses MUST be in this language)

USER PROFILE:
${formatAthleteIdentity(aiSettings)}
- FTP: ${user.ftp || 'Unknown'} watts
- Weight: ${
        effectiveWeight.value
          ? user.weightUnits === 'Pounds'
            ? (effectiveWeight.value / LBS_TO_KG).toFixed(1) + ' lbs'
            : effectiveWeight.value.toFixed(1) + ' kg'
          : 'Unknown'
      }
- Height: ${formatPromptHeight(user.height, user.heightUnits)}
- W/kg: ${user.ftp && effectiveWeight.value ? (user.ftp / effectiveWeight.value).toFixed(2) : 'Unknown'}
- Max HR: ${user.maxHr || 'Unknown'} bpm

ATHLETE PROFILE SCORES (1-10 scale):
- Current Fitness: ${user.currentFitnessScore || 'N/A'}/10
- Recovery Capacity: ${user.recoveryCapacityScore || 'N/A'}/10
- Nutrition Compliance: ${user.nutritionComplianceScore || 'N/A'}/10
- Training Consistency: ${user.trainingConsistencyScore || 'N/A'}/10

${profileInsights}

${aiSettings.aiContext ? `USER PROVIDED CONTEXT / ABOUT ME / SPECIAL INSTRUCTIONS:\n${aiSettings.aiContext}\n` : ''}

RECENT TRAINING (Last 30 days):
- Total workouts: ${recentWorkouts.length}
- Total TSS: ${describeTss(summarizeTss(recentWorkouts))}
- Average workout duration: ${avgWorkoutDuration.toFixed(0)} minutes
- Average Recovery Score: ${formatAverageRecovery(recentWellness)}
${recentWorkouts.length ? `- By sport:\n${describeBySport(recentWorkouts)}\n` : ''}${interruptions.length ? `\nHOLIDAYS, ILLNESS AND INJURY (last 30 days, from the athlete's calendar):\n${describeInterruptions(interruptions)}\n` : ''}
CURRENT ACTIVE GOALS TO REVIEW:
${goalsForReview}
${HEALTH_SAFETY_RULES}
INSTRUCTIONS:
Review each goal for:

1. **Realism**: Is the target achievable given current fitness, training volume, and timeframe?
2. **Alignment**: Does it align with the athlete's profile, strengths, and limitations?
3. **Progress**: Is current progress on track? If metrics are available, is progress rate appropriate?
4. **Conflicts**: Does it conflict with other goals or create unrealistic demands?
5. **Timing**: Is the timeframe appropriate? Too aggressive or too conservative?

For each goal, provide:
- Clear assessment (realistic, slightly ambitious, too ambitious, too conservative, needs adjustment)
- Specific rationale based on data
- Progress analysis if metrics available
- Concrete recommendations for improvement
- Any suggested adjustments to target, date, or priority
- Risks to watch for
- Support needed to succeed

Also identify:
- **Goal Conflicts**: Goals that compete for resources or contradict each other
- **Missing Areas**: Important areas not covered by current goals
- **Balance Issues**: Too many goals in one area, not enough in another

Provide an action plan with:
- Immediate actions
- Goals to adjust (and how) - Use Goal Titles, NOT UUIDs
- Goals to pause or archive - Use Goal Titles, NOT UUIDs
- New goals to consider

Be honest and constructive. The athlete wants real coaching advice, not cheerleading. Reference specific metrics and data points.`

      logger.log(`Generating goal review with Gemini (${aiSettings.aiModelPreference})`)

      // Generate structured review
      const reviewJson = await generateStructuredAnalysis<{
        goal_reviews?: unknown[]
        goal_conflicts?: unknown[]
      }>(prompt, goalReviewSchema, aiSettings.aiModelPreference, {
        userId,
        operation: 'goal_review',
        entityType: 'GoalReview',
        entityId: userId
      })

      logger.log('Goal review generated successfully', {
        goalsReviewed: reviewJson.goal_reviews?.length || 0,
        conflicts: reviewJson.goal_conflicts?.length || 0
      })

      return {
        success: true,
        userId,
        review: reviewJson
      }
    } catch (error) {
      logger.error('Error reviewing goals', { error })
      throw error
    }
  }
})
