/**
 * Lets made-up athletes ask the real AI model and writes every answer to a file for review.
 *
 *   npx tsx scripts/coach-check/run.ts --out <file.json> [--only fresh,ill] [--parts today,week,analysis,chat,structure]
 *                                      [--level flash|pro] [--repeat 1]
 *                                      [--model gpt-6-luna] [--thinking minimal|low|medium|high] [--steps 10]
 *
 * --model answers everything with that model, chat routing and summaries included.
 *
 * Needs a migrated LOCAL database (DATABASE_URL), REDIS_URL and GEMINI_API_KEY, and for a GPT model
 * AZURE_RESOURCE_NAME and AZURE_API_KEY. It refuses any
 * database that is not on this machine, because it deletes and creates its athletes there.
 */
import { config } from 'dotenv'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import type { CheckAthlete, Session } from './athletes'

config({ quiet: true })
process.env.NODE_ENV ??= 'development'
process.env.TASK_QUEUE_DRIVER ??= 'redis'
process.env.DISABLE_EMAILS = 'true'
process.env.SENTRY_ENABLED = 'false'

const { values: args } = parseArgs({
  options: {
    out: { type: 'string', default: 'coach-check.json' },
    only: { type: 'string' },
    parts: { type: 'string', default: 'today,week,analysis,chat,structure' },
    level: { type: 'string', default: 'flash' },
    model: { type: 'string' },
    thinking: { type: 'string', default: 'low' },
    steps: { type: 'string', default: '10' },
    repeat: { type: 'string', default: '1' }
  }
})

const database = new URL(process.env.DATABASE_URL || 'postgresql://missing/')
if (!['localhost', '127.0.0.1', '::1'].includes(database.hostname)) {
  throw new Error('Refused: DATABASE_URL is not on this machine.')
}
if (!/^\/(watts_wt_|coach_check|coach_e2e)/.test(database.pathname)) {
  throw new Error('Refused: use the database of a worktree, or one named coach_check.')
}

const EMAIL_DOMAIN = 'coach-check.test'
const DAY_MS = 86_400_000

// Without a server around it, the code still expects Nitro's createError.
;(globalThis as any).createError ??= (input: any) =>
  Object.assign(new Error(input.message || input.statusMessage), input)

const { ATHLETES, SESSIONS_TO_BUILD } = await import('./athletes')
const { prisma } = await import('../../server/utils/db')
const { runRecommendTodayActivity } = await import('../../trigger/recommend-today-activity')
const { runGenerateWeeklyPlan } = await import('../../trigger/generate-weekly-plan')
const { ensureTaskHandlersRegistered } = await import('../../cli/worker/task-handler-loader')
const { executeRegisteredTask } = await import('../../server/utils/task-registry')
const { getChatTurnRunner } = await import('../../server/utils/chat/turn-runner')
const { chatService } = await import('../../server/utils/services/chatService')
const { chatTurnService } = await import('../../server/utils/services/chatTurnService')
const { runGenerateStructuredWorkout } = await import('../../trigger/generate-structured-workout')
const { isModelConfigured } = await import('../../server/utils/ai-models')
const { refreshLlmSettingsCache } = await import('../../server/utils/ai-operation-settings')
const { getCurrentFitnessSummary } = await import('../../server/utils/training-stress')

/** A zone in which it is about eight in the morning, so that no answer is about a late hour. */
function morningTimezone() {
  const offset = ((8 - new Date().getUTCHours() + 36) % 24) - 12
  return offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`
}

function localToday(timezone: string) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date())
  return new Date(`${day}T00:00:00.000Z`)
}

/** A plausible recording: warm-up, the main part around the averages, cool-down. */
function streams(session: Session) {
  const length = session.minutes * 60
  const speed = session.km ? (session.km * 1000) / length : 0
  const hard = (session.rpe ?? 4) >= 7
  const time = Array.from({ length }, (_, i) => i)
  const effort = (i: number) => {
    const share = i / length
    if (share < 0.15 || share > 0.88) return 0.75
    if (!hard) return 1.06 + Math.sin(i / 90) * 0.03
    return Math.floor(i / 300) % 2 ? 1.3 : 0.82
  }
  return {
    time,
    distance: time.map((i) => Math.round(speed * i)),
    velocity: time.map((i) => speed * (0.9 + effort(i) * 0.1)),
    heartrate: time.map((i) => Math.round((session.hr ?? 130) * (0.8 + effort(i) * 0.19))),
    cadence: time.map(() => (session.type === 'Run' ? 86 : 88)),
    ...(session.watts ? { watts: time.map((i) => Math.round(session.watts! * effort(i))) } : {})
  }
}

async function seed(athlete: CheckAthlete) {
  const email = `${athlete.key}@${EMAIL_DOMAIN}`
  await prisma.llmUsage.deleteMany({ where: { user: { email } } })
  await prisma.chatRoom.deleteMany({ where: { users: { some: { user: { email } } } } })
  await prisma.workout.deleteMany({ where: { user: { email } } })
  await prisma.plannedWorkout.deleteMany({ where: { user: { email } } })
  await prisma.user.deleteMany({ where: { email } })

  const timezone = morningTimezone()
  const today = localToday(timezone)
  const dayAt = (daysAgo: number) => new Date(today.getTime() - daysAgo * DAY_MS)
  const now = new Date()
  const user = await prisma.user.create({
    data: {
      email,
      timezone,
      termsAcceptedAt: now,
      healthConsentAcceptedAt: now,
      aiConsentGranted: true,
      subscriptionTier: 'PRO',
      subscriptionStatus: 'ACTIVE',
      subscriptionPeriodEnd: new Date(now.getTime() + 30 * DAY_MS),
      aiModelPreference: args.level,
      ...athlete.user
    } as any
  })
  const userId = user.id

  const { ftp, lthr, maxHr, types, thresholdPace } = athlete.sport
  const hrZones = [0, 0.81, 0.9, 0.94, 1].map((from, i, all) => ({
    name: `Z${i + 1}`,
    min: i ? Math.round(lthr * from) + 1 : 0,
    max: i < 4 ? Math.round(lthr * all[i + 1]!) : maxHr
  }))
  const powerZones = ftp
    ? [0, 0.55, 0.75, 0.9, 1.05, 1.2].map((from, i, all) => ({
        name: `Z${i + 1}`,
        min: i ? Math.round(ftp * from) + 1 : 0,
        max: i < 5 ? Math.round(ftp * all[i + 1]!) : 2000
      }))
    : undefined
  await prisma.sportSettings.create({
    data: {
      userId,
      name: 'Default',
      isDefault: true,
      types,
      ftp,
      lthr,
      maxHr,
      thresholdPace,
      hrZones,
      powerZones,
      source: 'manual',
      externalId: `check-${userId}`
    }
  })

  // Newest last, so that the analyzed session is the last one done.
  let lastWorkoutId = ''
  for (let d = 90; d >= 1; d--) {
    const session = athlete.history(d)
    if (session) {
      const workout = await prisma.workout.create({
        data: {
          userId,
          externalId: `check-${userId}-${d}`,
          source: 'manual',
          // About seven in the morning of the athlete.
          date: new Date(now.getTime() - d * DAY_MS - 3_600_000),
          title: session.title,
          type: session.type,
          durationSec: session.minutes * 60,
          distanceMeters: session.km ? session.km * 1000 : null,
          averageWatts: session.watts || null,
          normalizedPower: session.watts ? Math.round(session.watts * 1.06) : null,
          averageHr: session.hr || null,
          maxHr: session.hr ? Math.min(maxHr, session.hr + 18) : null,
          tss: session.tss,
          rpe: session.rpe,
          ftp: ftp ?? null
        }
      })
      if (d <= 10)
        await prisma.workoutStream.create({ data: { workoutId: workout.id, ...streams(session) } })
      lastWorkoutId = workout.id
    }
  }
  for (let d = 30; d >= 0 && athlete.wellness; d--) {
    const values = athlete.wellness(d)
    if (values) await prisma.wellness.create({ data: { userId, date: dayAt(d), ...values } })
  }
  if (athlete.goal) {
    const { inDays, ...goal } = athlete.goal
    await prisma.goal.create({
      data: {
        userId,
        ...goal,
        priority: 'HIGH',
        targetDate: dayAt(-inDays),
        ...(goal.type === 'EVENT' ? { eventDate: dayAt(-inDays) } : {}),
        ...(goal.type === 'BODY_COMPOSITION'
          ? {
              metric: 'weight',
              startValue: user.weight,
              currentValue: user.weight,
              targetValue: 44
            }
          : {})
      }
    })
  }
  if (athlete.event) {
    const { inDays, ...event } = athlete.event
    await prisma.event.create({ data: { userId, date: dayAt(-inDays), type: 'Race', ...event } })
  }
  for (const { inDays, session } of athlete.planned) {
    await prisma.plannedWorkout.create({
      data: {
        userId,
        externalId: `check-${randomUUID()}`,
        date: dayAt(-inDays),
        title: session.title,
        type: session.type,
        durationSec: session.minutes * 60,
        tss: session.tss
      }
    })
  }
  for (const note of athlete.notes ?? []) {
    await prisma.calendarNote.create({
      data: {
        userId,
        externalId: `check-${randomUUID()}`,
        source: 'manual',
        category: note.category,
        title: note.title,
        description: note.description,
        startDate: dayAt(note.from),
        endDate: dayAt(note.to)
      }
    })
  }
  for (const symptom of athlete.symptoms ?? []) {
    await prisma.athleteJourneyEvent.create({
      data: {
        userId,
        eventType: symptom.eventType ?? 'SYMPTOM',
        category: symptom.category as any,
        severity: symptom.severity,
        description: symptom.description,
        timestamp: new Date(now.getTime() - symptom.daysAgo * DAY_MS)
      }
    })
  }
  if (athlete.nutrition) {
    await prisma.userNutritionSettings.create({ data: { userId, ...athlete.nutrition } })
  }
  for (const dayOfWeek of athlete.availability ? [0, 1, 2, 3, 4, 5, 6] : []) {
    const free = athlete.availability!.includes(dayOfWeek)
    await prisma.trainingAvailability.create({
      data: { userId, dayOfWeek, morning: free, evening: free, bikeAccess: free }
    })
  }
  return { userId, today, lastWorkoutId }
}

async function askChat(userId: string, messages: string[]) {
  const room = await prisma.chatRoom.create({
    data: { name: 'New Chat', users: { create: [{ userId }] } }
  })
  const answers = []
  for (const content of messages) {
    const message = await chatService.saveUserMessage({
      userId,
      roomId: room.id,
      content,
      role: 'user'
    })
    const { turn } = await chatTurnService.createTurnOnce({
      roomId: room.id,
      userId,
      userMessageId: message!.id,
      request: {
        files: [],
        lastMessageId: message!.id,
        content,
        coachingContext: { actorUserId: userId, isCoaching: false }
      } as any
    })
    await chatTurnService.enqueueTurn(turn.id, userId)
    const deadline = Date.now() + 240_000
    let done
    do {
      await new Promise((resolve) => setTimeout(resolve, 500))
      done = await prisma.chatTurn.findUnique({
        where: { id: turn.id },
        include: { toolExecutions: { orderBy: { createdAt: 'asc' } } }
      })
    } while (!done?.finishedAt && Date.now() < deadline)
    const answer = await prisma.chatMessage.findFirst({
      where: { roomId: room.id, senderId: 'ai_agent' },
      orderBy: { createdAt: 'desc' }
    })
    answers.push({
      question: content,
      status: done?.status,
      failure: done?.failureReason ?? undefined,
      answer: answer?.turnId === turn.id ? answer.content : null,
      tools: done?.toolExecutions.map(({ toolName, metadata, status, result }: any) => ({
        toolName,
        status,
        metadata,
        result: JSON.stringify(result ?? null).slice(0, 1500)
      }))
    })
  }
  return answers
}

const settle = async (name: string, work: () => Promise<unknown>) => {
  try {
    return await work()
  } catch (error: any) {
    console.error(`${name} failed:`, error)
    return { error: String(error?.message || error) }
  }
}

const only = args.only?.split(',')
const parts = args.parts!.split(',')
const results: any[] = []

if (args.model) {
  if (!isModelConfigured(args.model)) throw new Error(`No keys for ${args.model}.`)
  for (const level of ['flash', 'pro']) {
    const settings = {
      model: level,
      modelId: args.model,
      thinkingBudget: 0,
      thinkingLevel: args.thinking!,
      maxSteps: Number(args.steps)
    }
    await prisma.llmAnalysisLevelSettings.upsert({
      where: { level },
      create: { level, ...settings },
      update: settings
    })
  }
  await refreshLlmSettingsCache()
} else {
  await prisma.llmAnalysisLevelSettings.deleteMany()
}

await ensureTaskHandlersRegistered()
const analyzeWorkout = (workoutId: string) =>
  executeRegisteredTask('analyze-workout', { workoutId, source: 'MANUAL' })
getChatTurnRunner().start()

async function check(athlete: CheckAthlete) {
  for (let round = 1; round <= Number(args.repeat); round++) {
    const { userId, today, lastWorkoutId } = await seed(athlete)
    const result: any = {
      athlete: athlete.key,
      round,
      about: athlete.about,
      expect: athlete.expect,
      fitness: await getCurrentFitnessSummary(userId)
    }

    if (parts.includes('analysis')) {
      result.analysis = await settle('analysis', async () => {
        const run = await analyzeWorkout(lastWorkoutId)
        const workout = await prisma.workout.findUnique({ where: { id: lastWorkoutId } })
        const { title, type, durationSec, tss, averageHr, averageWatts, rpe, aiAnalysisJson } =
          workout!
        return {
          run,
          workout: { title, type, durationSec, tss, averageHr, averageWatts, rpe },
          aiAnalysisJson
        }
      })
    }
    if (parts.includes('today')) {
      result.today = await settle('today', async () => {
        const row = await prisma.activityRecommendation.create({
          data: {
            userId,
            date: today,
            recommendation: 'proceed',
            confidence: 0,
            reasoning: '',
            status: 'PROCESSING'
          }
        })
        const run = await runRecommendTodayActivity({
          userId,
          date: today,
          recommendationId: row.id
        })
        const [advice, wellness] = await Promise.all([
          prisma.activityRecommendation.findUnique({ where: { id: row.id } }),
          prisma.wellness.findUnique({ where: { userId_date: { userId, date: today } } })
        ])
        return {
          run,
          recommendation: advice?.recommendation,
          reasoning: advice?.reasoning,
          analysisJson: advice?.analysisJson,
          wellnessAnalysis: wellness?.aiAnalysisJson
        }
      })
    }
    if (parts.includes('chat')) {
      result.chats = []
      for (const chat of athlete.chats) {
        const answers = await settle(`chat ${chat.id}`, () => askChat(userId, chat.messages))
        result.chats.push({ id: chat.id, expect: chat.expect, answers })
      }
    }
    if (parts.includes('structure')) {
      result.structures = []
      for (const session of SESSIONS_TO_BUILD.filter(({ type }) =>
        athlete.sport.types.includes(type)
      )) {
        result.structures.push(
          await settle(`structure ${session.title}`, async () => {
            const { id } = await prisma.plannedWorkout.create({
              data: {
                userId,
                externalId: `check-${randomUUID()}`,
                date: new Date(today.getTime() + 2 * DAY_MS),
                title: session.title,
                description: session.description,
                type: session.type,
                durationSec: session.minutes * 60,
                tss: session.tss
              }
            })
            const run = await runGenerateStructuredWorkout({ plannedWorkoutId: id })
            const built = await prisma.plannedWorkout.findUnique({ where: { id } })
            // Not left on the calendar, where the weekly plan would work around it.
            await prisma.plannedWorkout.deleteMany({ where: { id } })
            return {
              asked: session,
              run,
              minutes: Math.round((built?.durationSec ?? 0) / 60),
              tss: built?.tss,
              structure: built?.structuredWorkout
            }
          })
        )
      }
    }
    // Last, because it replaces what is planned.
    if (parts.includes('week')) {
      result.week = await settle('week', async () => {
        const run = await runGenerateWeeklyPlan({
          userId,
          startDate: new Date(today.getTime() + DAY_MS),
          // Not seven: that would be the calendar week, most of which may be over.
          daysToPlan: 8,
          userInstructions: athlete.weekInstructions
        })
        const planned = await prisma.plannedWorkout.findMany({
          where: { userId, date: { gt: today } },
          orderBy: { date: 'asc' }
        })
        const plan = await prisma.weeklyTrainingPlan.findFirst({
          where: { userId },
          orderBy: { createdAt: 'desc' }
        })
        return {
          run,
          summary: (plan?.planJson as any)?.weekSummary,
          sessions: planned.map(
            ({ date, title, type, durationSec, tss, workIntensity, description, managedBy }) => ({
              date: date.toISOString().slice(0, 10),
              title,
              type,
              minutes: Math.round((durationSec ?? 0) / 60),
              tss,
              workIntensity,
              description,
              managedBy
            })
          )
        }
      })
    }

    result.usage = await prisma.llmUsage.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      select: {
        operation: true,
        model: true,
        promptTokens: true,
        completionTokens: true,
        reasoningTokens: true,
        cachedTokens: true,
        cacheWriteTokens: true,
        responseFull: true,
        estimatedCost: true,
        durationMs: true,
        success: true,
        errorMessage: true,
        promptFull: true
      }
    })
    result.cost = result.usage.reduce((sum: number, row: any) => sum + (row.estimatedCost ?? 0), 0)
    results.push(result)
    writeFileSync(args.out!, JSON.stringify(results, null, 2))
    console.log(
      `${athlete.key} #${round}: ${result.usage.length} calls, $${result.cost.toFixed(4)}`
    )
  }
}

// The athletes share nothing, so they are checked at the same time.
await Promise.all(ATHLETES.filter(({ key }) => !only || only.includes(key)).map(check))

console.log(
  `Total $${results.reduce((sum, { cost }) => sum + cost, 0).toFixed(4)}, written to ${args.out}`
)
process.exit(0)
