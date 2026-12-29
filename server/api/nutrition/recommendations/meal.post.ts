import { isDeepStrictEqual } from 'node:util'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '../../../utils/auth-guard'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { prisma } from '../../../utils/db'
import { bodyMetricResolver } from '../../../utils/services/bodyMetricResolver'
import {
  athleteWeight,
  mealRecommendationService
} from '../../../utils/services/mealRecommendationService'

/** A completed suggestion for the same window and targets is reused for this long. */
const RECOMMENDATION_REUSE_MS = 30 * 60 * 1000

function targetsMatch(contextJson: any, body: any) {
  const requested = contextJson?.requestedTargets
  if (!requested) return false

  // No target is not the same as a target of zero
  const same = (a: unknown, b: unknown) =>
    a == null || b == null ? a == b : Number(a) === Number(b)
  return (
    same(requested.carbs, body.targetCarbs) &&
    same(requested.protein, body.targetProtein) &&
    same(requested.kcal, body.targetKcal)
  )
}

/**
 * Whether the athlete has eaten nothing since, the day still has the same target, and a new
 * suggestion would be for the same window. Without a window in the request, the time chooses it.
 */
function targetMatches(contextJson: any, current: any) {
  const stored = contextJson?.targetContext?.dailyCarbStatus
  if (!stored || contextJson.targetWindow === undefined) return false
  return (
    stored.actual === current.dailyCarbStatus?.actual &&
    stored.target === current.dailyCarbStatus?.target &&
    isDeepStrictEqual(contextJson.targetWindow, current.window)
  )
}

/** Portions are capped by body weight, so a corrected weight needs a new suggestion. */
function weightMatches(contextJson: any, weightKg: number | null) {
  const stored = contextJson?.athlete
  const current = athleteWeight(weightKg)
  return (
    stored?.weightKg === current.weightKg &&
    Boolean(stored.weightIsAssumed) === Boolean(current.weightIsAssumed)
  )
}

const constraintFields = [
  'dietaryProfile',
  'foodAllergies',
  'foodIntolerances',
  'lifestyleExclusions'
] as const

function constraintsMatch(contextJson: any, settings: any) {
  const stored = contextJson?.constraints
  // Missing or malformed snapshots cannot establish that the cached meal is still suitable.
  if (!stored) return false

  // Keep normalization aligned with mealRecommendationService.toUpperStringArray.
  const normalize = (value: unknown): string[] =>
    Array.isArray(value)
      ? value
          .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
          .map((entry) => entry.trim().toUpperCase())
      : []

  return constraintFields.every((field) => {
    if (
      !Array.isArray(stored[field]) ||
      stored[field].some((entry: unknown) => typeof entry !== 'string')
    ) {
      return false
    }
    const previous = new Set(normalize(stored[field]))
    const current = new Set(normalize(settings?.[field]))
    return previous.size === current.size && [...previous].every((entry) => current.has(entry))
  })
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:write'])
  const userId = user.id
  const body = (await readBody(event)) ?? {}

  if (!body.date) {
    throw createError({ statusCode: 400, message: 'Date is required' })
  }

  const date = new Date(body.date)
  if (Number.isNaN(date.getTime())) {
    throw createError({ statusCode: 400, message: 'Invalid date' })
  }

  const requestedTargets = {
    carbs: body.targetCarbs ?? null,
    protein: body.targetProtein ?? null,
    kcal: body.targetKcal ?? null
  }

  // The model has just found nothing for this: only the catalog is asked again.
  let catalogOnly = false

  // Reuse only while targets, food eaten and current dietary constraints still match.
  // Explicit regeneration (refresh, forceLlm) always bypasses the cache.
  if (!body.forceLlm && !body.refresh) {
    // That nothing fits is an answer too, which the model would only give again. After a request
    // for the model alone it says nothing about the catalog.
    const noMatch = (skippedCatalog: boolean): Prisma.NutritionRecommendationWhereInput => ({
      status: 'FAILED',
      resultJson: { path: ['reason'], equals: 'NO_MATCH' },
      contextJson: { path: ['skippedCatalog'], equals: skippedCatalog }
    })
    const findRecent = (answers: Prisma.NutritionRecommendationWhereInput[]) =>
      prisma.nutritionRecommendation.findFirst({
        where: {
          userId,
          date,
          scope: 'MEAL',
          windowType: body.windowType ?? null,
          OR: answers,
          updatedAt: { gte: new Date(Date.now() - RECOMMENDATION_REUSE_MS) }
        },
        orderBy: { updatedAt: 'desc' }
      })

    const isCurrent = async (contextJson: any) => {
      if (!targetsMatch(contextJson, body)) return false
      const settings = await prisma.userNutritionSettings.findUnique({
        where: { userId },
        select: {
          dietaryProfile: true,
          foodAllergies: true,
          foodIntolerances: true,
          lifestyleExclusions: true
        }
      })
      return (
        constraintsMatch(contextJson, settings) &&
        weightMatches(
          contextJson,
          (await bodyMetricResolver.resolveEffectiveWeight(userId)).value
        ) &&
        targetMatches(
          contextJson,
          await mealRecommendationService.getCurrentTarget(
            userId,
            date,
            body.windowType ?? undefined
          )
        )
      )
    }

    const recent = await findRecent([{ status: 'COMPLETED' }, noMatch(false)])
    if (recent && (await isCurrent(recent.contextJson))) {
      return {
        success: true,
        cached: true,
        runId: recent.runId,
        recommendationId: recent.id
      }
    }
    const failedModel = await findRecent([noMatch(true)])
    catalogOnly = Boolean(failedModel && (await isCurrent(failedModel.contextJson)))
  }

  const recommendation = await prisma.nutritionRecommendation.create({
    data: {
      userId,
      date,
      scope: 'MEAL',
      windowType: body.windowType,
      status: 'PROCESSING',
      contextJson: { requestedTargets }
    }
  })

  let handle: { id: string }
  try {
    handle = await dispatchTask(
      'recommend-nutrition-meal',
      {
        userId,
        date: body.date,
        windowType: body.windowType,
        forceLlm: body.forceLlm,
        ...(catalogOnly && { catalogOnly }),
        targetCarbs: body.targetCarbs,
        targetProtein: body.targetProtein,
        targetKcal: body.targetKcal,
        recommendationId: recommendation.id
      },
      {
        concurrencyKey: userId,
        tags: [`user:${userId}`]
      }
    )
  } catch (error) {
    await prisma.nutritionRecommendation.update({
      where: { id: recommendation.id },
      data: {
        status: 'FAILED',
        contextJson: {
          requestedTargets,
          error: 'ENQUEUE_FAILED',
          errorMessage: error instanceof Error ? error.message : String(error)
        }
      }
    })

    throw createError({ statusCode: 500, message: 'Failed to start meal recommendation' })
  }

  await prisma.nutritionRecommendation.update({
    where: { id: recommendation.id },
    data: { runId: handle.id }
  })

  return {
    success: true,
    cached: false,
    runId: handle.id,
    recommendationId: recommendation.id
  }
})
