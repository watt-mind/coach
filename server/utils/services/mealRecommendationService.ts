import { prisma } from '../db'
import { bodyMetricResolver } from './bodyMetricResolver'
import { metabolicService } from './metabolicService'
import { generateStructuredAnalysis } from '../gemini'
import { logger } from '@trigger.dev/sdk/v3'
import { windowWorkoutIds } from '../../../shared/window-keys'
import { dietaryConstraintValues, mealNamesExcludedFood } from '../nutrition/dietary-constraints'
import { isCarbTargetCovered } from '../nutrition/logged-window'

export interface MealRecommendationOptions {
  scope: 'MEAL' | 'DAY'
  windowType?: string
  forceLlm?: boolean
  targetCarbs?: number
  targetProtein?: number
  targetKcal?: number
  recommendationId?: string
  runId?: string
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
}

function toUpperStringArray(value: unknown): string[] {
  return toStringArray(value).map((entry) => entry.trim().toUpperCase())
}

function joinOrNone(values: unknown): string {
  const normalized = toStringArray(values)
  return normalized.length ? normalized.join(', ') : 'None'
}

/**
 * Reduces a window identity to the catalog's coarse bucket.
 *
 * Callers pass anything from a bare type (`PRE_WORKOUT`) to a stable window key
 * (`PRE_WORKOUT#2`, `DAILY_BASE:breakfast`); all of them must resolve to the same bucket, or the
 * catalog query silently matches nothing and every suggestion falls through to the LLM.
 */
export function mapWindowTypeToCatalogType(windowType?: string): string | undefined {
  if (!windowType) return undefined

  const base = String(windowType).split('#')[0]?.split(':')[0]?.trim().toUpperCase()
  if (!base) return undefined

  if (base === 'DAILY_BASE' || base === 'BASE') return 'BASE'
  if (base.endsWith('_WORKOUT')) return base.split('_')[0]
  return base
}

/** Portions need a weight. An assumed one is marked, so that it is never told as the athlete's. */
export function athleteWeight(weightKg?: number | null) {
  return weightKg ? { weightKg } : { weightKg: 75, weightIsAssumed: true }
}

/** The most carbohydrate in one sitting (g/kg). */
const SITTING_CARB_CAP_PER_KG = 2.0

/** An option may differ from its target by this share, or by a few grams for a small target. */
const CARB_TOLERANCE = 0.2
const MIN_CARB_TOLERANCE_G = 5
/** Eggs, meat and vegetables hold a few grams, also in a meal for a day with no room left. */
const TRACE_CARBS_G = 4

function normalizeTarget(value?: number): number | undefined {
  if (typeof value !== 'number') return undefined
  if (!Number.isFinite(value) || value <= 0) return undefined
  return Math.round(value)
}

function getScoringWeights(windowType?: string) {
  if (mapWindowTypeToCatalogType(windowType) === 'BASE') {
    return { carbs: 0.55, protein: 0.35, kcal: 0.1 }
  }
  return { carbs: 0.75, protein: 0.2, kcal: 0.05 }
}

/**
 * Finds the window a recommendation is for. Several windows of the same type can exist on one day,
 * so an exact key match is tried before falling back to the type, where the first one that has not
 * ended counts. A window that is named but not there is never replaced by another one.
 */
function findWindow(targetContext: any, windowType?: string) {
  if (!windowType) return targetContext?.nextFuelingWindow

  const progress: any[] = Array.isArray(targetContext?.windowProgress)
    ? targetContext.windowProgress
    : []

  return (
    progress.find((entry) => entry?.windowKey === windowType) ||
    progress.find(
      (entry) => entry?.type === windowType && !(new Date(entry.endTime).getTime() < Date.now())
    ) ||
    progress.find((entry) => entry?.type === windowType)
  )
}

/** What a suggestion was made for. It stays valid while its window is the same in all of this. */
export function describeTargetWindow(window: any) {
  if (!window) return null
  return {
    windowKey: window.windowKey ?? null,
    plannedWorkoutIds: windowWorkoutIds(window),
    startTime: window.startTime ?? null,
    endTime: window.endTime ?? null,
    fuelingStrategy: window.fuelingStrategy ?? null,
    requiredCarbs: window.requiredCarbs ?? null,
    openCarbs: window.openCarbs ?? null,
    targetCarbs: window.targetCarbs ?? null,
    targetProtein: window.targetProtein ?? null,
    targetFat: window.targetFat ?? null,
    targetKcal: window.targetKcal ?? null
  }
}

/**
 * Rounds a scaled ingredient quantity without losing small amounts. Rounding everything to whole
 * units made the listed ingredients drift away from the stated macros - a 5g item scaled by 0.4
 * became 2g, a 25% error the totals never reflected.
 */
function roundQuantity(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  if (value >= 10) return Math.round(value)
  return Math.round(value * 10) / 10
}

/**
 * How much carbohydrate the day still has room for, if the context knows.
 */
function getDayRemainingCarbs(targetContext: any): number | undefined {
  const remaining = Number(targetContext?.dailyCarbStatus?.remaining ?? NaN)
  return Number.isFinite(remaining) && remaining >= 0 ? Math.round(remaining) : undefined
}

/**
 * The carbohydrate to suggest for a window. Zero is a target of its own, for a window that is only
 * for drinking or already covered. It is never more than the day still has room for: planning each
 * window in isolation could add up to a day well past its own target.
 */
function resolveTargetCarbs(targetContext: any, window: any, requested?: number | null): number {
  const target = [
    requested,
    // Also counts what was eaten shortly before the window
    window?.requiredCarbs,
    window?.unmetCarbs,
    targetContext?.suggestedIntakeNow?.carbs
  ].find((value) => typeof value === 'number' && Number.isFinite(value))
  return Math.min(
    Math.max(0, Math.round(target ?? 0)),
    getDayRemainingCarbs(targetContext) ?? Infinity
  )
}

/**
 * A request can name the whole target of a window that is partly eaten already. It gets what is
 * still open there. A larger request is one meal for the unplanned windows that start together.
 */
function limitToOpenCarbs(targetContext: any, window: any, requested?: number) {
  if (requested == null || typeof window?.openCarbs !== 'number') return requested
  let open = window.openCarbs
  if (requested > Number(window.targetCarbs || 0)) {
    for (const other of targetContext?.windowProgress ?? []) {
      const isUnplanned = !other.planMealId || other.planMealStatus === 'SKIPPED'
      if (other !== window && other.startTime === window.startTime && isUnplanned) {
        open += Number(other.openCarbs || 0)
      }
    }
  }
  return Math.min(requested, open)
}

/**
 * Hourly portions for a window during a workout, which is eaten little by little. A meal at any
 * other time is one portion.
 */
function resolvePortionCount(window: any, windowType?: string, durationHours?: number): number {
  if (mapWindowTypeToCatalogType(window?.type || windowType) !== 'INTRA') return 1
  const hours =
    durationHours ??
    (new Date(window?.endTime).getTime() - new Date(window?.startTime).getTime()) / 3_600_000
  // A few minutes more than a full hour need no portion of their own
  return Number.isFinite(hours) ? Math.max(1, Math.ceil(hours - 0.1)) : 1
}

/** Tells the athlete how a suggestion for a long workout is divided. */
function portionFields(portions: number, carbs: number) {
  return portions > 1 ? { portions, portionCarbs: Math.round(carbs / portions) } : {}
}

/**
 * Rejects an option whose ingredients name something the athlete cannot eat.
 *
 * Catalog tags are mostly descriptive and the model only ever sees constraints as prose, so both
 * catalog templates and model output are checked here rather than trusted.
 */
function violatesConstraints(option: any, constraints: any): boolean {
  return mealNamesExcludedFood(option, dietaryConstraintValues(constraints))
}

/** Drops suggested swaps that would bring an excluded food back into an accepted meal. */
function withSafeSubstitutions(option: any, constraints: any) {
  if (!Array.isArray(option?.substitutions)) return option

  return {
    ...option,
    substitutions: option.substitutions.filter(
      (entry: unknown) => !violatesConstraints({ title: entry }, constraints)
    )
  }
}

/** The tag a template needs under the liquid rescue strategy, by catalog window. */
const RESCUE_TAGS: Record<string, string> = { PRE: 'LIQUID-ONLY', INTRA: 'LOW-FIBER' }

/** Whether a catalog template may be suggested to this athlete, under the strategy of the window. */
export function isTemplateAllowed(template: any, constraints: any, strategy?: string): boolean {
  const tags = toUpperStringArray(template.constraintTags)
  const hasConflict = tags.some(
    (tag) =>
      constraints.foodAllergies.includes(tag) ||
      constraints.lifestyleExclusions.includes(tag) ||
      constraints.foodIntolerances.includes(tag)
  )
  if (hasConflict || violatesConstraints(template, constraints)) return false

  const rescueTag = strategy === 'LOW_FIBER_LIQUID' && RESCUE_TAGS[template.windowType]
  if (rescueTag && !tags.includes(rescueTag)) return false

  const buckets = toUpperStringArray(template.dietaryBuckets)
  // Vegan food is vegetarian too, which stored templates don't say
  if (buckets.includes('VEGAN')) buckets.push('VEGETARIAN')
  return (constraints.dietaryProfile || []).every((profile: string) => buckets.includes(profile))
}

/** Whether a meal holds clearly more carbohydrate than its target allows. */
export function exceedsCarbTarget(carbs: number, target: number): boolean {
  return carbs - target > Math.max(target * CARB_TOLERANCE, MIN_CARB_TOLERANCE_G)
}

/** The carbohydrate of one gel, as the ride checklist counts them. */
const GEL_CARBS_G = 30

/** Sports products that are taken whole, unlike a banana or a rice cake. */
const isWholeUnit = (ingredient: any) =>
  /\b(gels?|bars?|chews?)\b/i.test(String(ingredient?.item)) && ingredient?.unit === 'piece'

/** The whole units that are all the carbohydrate of a template, so that they set its amounts. */
function getWholeUnit(ingredients: any[], baseCarbs: number) {
  const unit = ingredients.find(isWholeUnit)
  const isAlone = ingredients.every(
    (entry) => entry === unit || /^water$/i.test(String(entry?.item))
  )
  if (!unit || !isAlone) return undefined
  const perUnit = /gel/i.test(String(unit.item)) ? GEL_CARBS_G : baseCarbs / Number(unit.quantity)
  return { ingredient: unit, carbs: perUnit }
}

const MACRO_KEYS = ['carbs', 'protein', 'fat', 'kcal'] as const

/**
 * The share of a template's macros that stays put when it is scaled. Without macros on every
 * non-scalable ingredient that share is unknown, so the whole template has to scale instead.
 */
function getFixedPortion(ingredients: any[]) {
  const fixed = ingredients.filter((ingredient) => !ingredient.isScalable)
  const scaleAll = !fixed.every((ingredient) => ingredient.macros)
  const macros = { carbs: 0, protein: 0, fat: 0, kcal: 0 }

  if (!scaleAll) {
    for (const ingredient of fixed) {
      for (const key of MACRO_KEYS) macros[key] += Number(ingredient.macros[key] || 0)
    }
  }

  return { macros, scaleAll }
}

/** Drops options that break the limits the model was given. */
function missesTarget(
  option: any,
  targetCarbs: number,
  dayRemaining = Infinity,
  maxCarbs = Infinity
): boolean {
  const carbs = Number(option?.totals?.carbs || 0)
  if (!Number.isFinite(carbs) || carbs < 0) return true
  // The tolerance around the target never stretches these two limits
  if (carbs > Math.max(dayRemaining, TRACE_CARBS_G) || carbs > maxCarbs) return true
  if (targetCarbs > 0 && carbs === 0) return true
  const tolerance = Math.max(targetCarbs * CARB_TOLERANCE, MIN_CARB_TOLERANCE_G)
  return Math.abs(carbs - targetCarbs) > tolerance
}

function sanitizeMealTitle(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return ''
  return raw.replace(/^(?:\s*(?:option\s*\d+|daily\s*base)\s*[:\-–]\s*)+/i, '').trim()
}

function normalizeOptionShape(option: any) {
  const normalizedIngredients = Array.isArray(option?.ingredients)
    ? option.ingredients
    : Array.isArray(option?.items)
      ? option.items
      : []

  return {
    ...option,
    title: sanitizeMealTitle(option?.title) || option?.title || 'Meal Option',
    ingredients: normalizedIngredients
  }
}

function normalizeRecommendationOptions(options: any[]): any[] {
  return options.map((option) => normalizeOptionShape(option))
}

function buildRecommendationResult(
  source: 'catalog' | 'llm',
  options: any[],
  extra: Record<string, unknown> = {}
) {
  const normalized = normalizeRecommendationOptions(options)
  return {
    status: 'ready',
    source,
    options: normalized,
    recommendations: normalized,
    ...extra
  }
}

const recommendationSchema = {
  type: 'object',
  properties: {
    options: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                item: { type: 'string' },
                quantity: { type: 'number' },
                unit: { type: 'string' },
                isScalable: { type: 'boolean' }
              },
              required: ['item', 'quantity', 'unit', 'isScalable']
            }
          },
          totals: {
            type: 'object',
            properties: {
              carbs: { type: 'number' },
              protein: { type: 'number' },
              fat: { type: 'number' },
              kcal: { type: 'number' }
            },
            required: ['carbs', 'protein', 'fat', 'kcal']
          },
          prepMinutes: { type: 'number' },
          timing: { type: 'string' },
          absorptionType: {
            type: 'string',
            enum: ['RAPID', 'FAST', 'BALANCED', 'DENSE', 'HYPER_LOAD']
          },
          substitutions: {
            type: 'array',
            items: { type: 'string' }
          },
          reasoningText: { type: 'string' }
        },
        required: ['title', 'items', 'totals', 'absorptionType', 'timing']
      }
    }
  },
  required: ['options']
}

export const mealRecommendationService = {
  sanitizeMealTitle,

  async ensureRecommendationRecord(userId: string, date: Date, options: MealRecommendationOptions) {
    const { recommendationId, runId, scope, windowType } = options
    if (recommendationId) {
      await prisma.nutritionRecommendation.update({
        where: { id: recommendationId },
        data: {
          status: 'PROCESSING',
          runId: runId || undefined
        }
      })
      return { id: recommendationId }
    }

    return prisma.nutritionRecommendation.create({
      data: {
        userId,
        date,
        scope,
        windowType,
        status: 'PROCESSING',
        runId,
        contextJson: {}
      }
    })
  },

  /** The window that a suggestion would be made for now, and the carbohydrate of its day. */
  async getCurrentTarget(userId: string, date: Date, windowType?: string): Promise<any> {
    const targetContext = await metabolicService.getMealTargetContext(userId, date)
    const next: any = targetContext?.nextFuelingWindow
    if (!windowType && next?.planDate) {
      return this.getCurrentTarget(userId, new Date(next.planDate), next.windowKey)
    }
    return {
      window: describeTargetWindow(findWindow(targetContext, windowType)),
      dailyCarbStatus: targetContext?.dailyCarbStatus
    }
  },

  /**
   * Generates meal recommendations for a specific user, date, and optionally a window.
   */
  async getRecommendations(
    userId: string,
    date: Date,
    options: MealRecommendationOptions
  ): Promise<any> {
    const {
      scope,
      windowType,
      forceLlm = false,
      targetCarbs,
      targetProtein,
      targetKcal,
      runId
    } = options

    const recommendation = await this.ensureRecommendationRecord(userId, date, options)

    try {
      const targetContext = await metabolicService.getMealTargetContext(userId, date)
      const next: any = targetContext?.nextFuelingWindow
      if (!windowType && next?.planDate) {
        // Around midnight the next window can be planned with the day before or after, where its
        // key names another window than on this day.
        const result: any = await this.getRecommendations(userId, new Date(next.planDate), {
          ...options,
          windowType: next.windowKey,
          recommendationId: recommendation.id
        })
        return { ...result, date: next.planDate }
      }
      const found = findWindow(targetContext, windowType)
      const windowKey: string | undefined = found?.windowKey
      const plannedWorkoutIds = windowWorkoutIds(found)
      const offeredWindow = {
        // The plan day that the window is of, which is not always the day asked for
        date: date.toISOString().slice(0, 10),
        windowKey,
        // The key can pass to another session before a meal is saved
        ...(plannedWorkoutIds.length > 0 && { plannedWorkoutIds })
      }
      const window = windowKey ?? windowType

      // With targets of its own the caller needs nothing from the window but its type
      const available: any[] = targetContext?.windowProgress ?? []
      if (windowType && !found && targetCarbs == null && available.length > 0) {
        const unavailable = {
          status: 'error',
          message: `This day has no ${windowType} window. Choose one of its windows: ${available.map((entry) => entry.windowKey || entry.type).join(', ')}.`,
          availableWindows: available.map((entry) => ({
            windowKey: entry.windowKey,
            type: entry.type,
            startTime: entry.startTime
          }))
        }
        await prisma.nutritionRecommendation.update({
          where: { id: recommendation.id },
          data: { status: 'FAILED', resultJson: unavailable as any, runId: runId || undefined }
        })
        return { recommendationId: recommendation.id, runId: runId || null, ...unavailable }
      }

      const carbs = limitToOpenCarbs(targetContext, found, targetCarbs)
      // What the meals are sized for, which a client can show
      const sizedFor = found ? { targetCarbs: resolveTargetCarbs(targetContext, found, carbs) } : {}
      // Several windows that start together count with what is open in all of them.
      const isCovered = isCarbTargetCovered(
        Number(found?.targetCarbs || 0),
        Math.max(found?.openCarbs ?? Infinity, carbs ?? 0)
      )
      // The other nutrients of a partly eaten window shrink along with its carbohydrate.
      const openShare = carbs && targetCarbs && !isCovered ? carbs / targetCarbs : 1
      const targets = {
        carbs,
        protein: targetProtein && targetProtein * openShare,
        kcal: targetKcal && targetKcal * openShare,
        ...(openShare < 1 && found?.targetFat && { fat: found.targetFat * openShare })
      }

      const settings = await prisma.userNutritionSettings.findUnique({
        where: { userId },
        select: {
          dietaryProfile: true,
          foodAllergies: true,
          foodIntolerances: true,
          lifestyleExclusions: true
        }
      })
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { weight: true, weightSourceMode: true }
      })
      const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(userId, {
        weight: user?.weight,
        weightSourceMode: user?.weightSourceMode
      })

      const context = {
        targetContext,
        constraints: {
          dietaryProfile: toUpperStringArray(settings?.dietaryProfile),
          foodAllergies: toUpperStringArray(settings?.foodAllergies),
          foodIntolerances: toUpperStringArray(settings?.foodIntolerances),
          lifestyleExclusions: toUpperStringArray(settings?.lifestyleExclusions)
        },
        athlete: athleteWeight(effectiveWeight.value)
      }
      const catalogOptions = await this.selectFromCatalog(context, scope, window, targets)
      // The model is asked about a window that was eaten already only when the athlete wants that.
      const needsNoModel = catalogOptions.length >= 1 || isCovered

      await prisma.nutritionRecommendation.update({
        where: { id: recommendation.id },
        data: {
          contextJson: {
            ...context,
            targetWindow: describeTargetWindow(found),
            // Without this, another request would ask the model the same again
            skippedCatalog: Boolean(forceLlm) && needsNoModel,
            // Kept so a repeat request for the same window and targets can reuse this result
            // instead of paying for another model run.
            requestedTargets: {
              carbs: targetCarbs ?? null,
              protein: targetProtein ?? null,
              kcal: targetKcal ?? null
            }
          } as any,
          runId: runId || undefined
        }
      })

      if (!forceLlm && needsNoModel) {
        // Stored with the window, so that a later read says which sessions it was for
        const result = buildRecommendationResult('catalog', catalogOptions, {
          ...offeredWindow,
          ...sizedFor
        })

        await prisma.nutritionRecommendation.update({
          where: { id: recommendation.id },
          data: {
            status: 'COMPLETED',
            resultJson: result as any
          }
        })

        return { recommendationId: recommendation.id, runId: runId || null, ...result }
      }

      const llmResult = await this.generateLlmRecommendation(
        userId,
        date,
        context,
        scope,
        window,
        targets
      )

      await prisma.nutritionRecommendation.update({
        where: { id: recommendation.id },
        data: {
          status: llmResult.status === 'ready' ? 'COMPLETED' : 'FAILED',
          resultJson: { ...offeredWindow, ...sizedFor, ...llmResult } as any,
          runId: runId || undefined
        }
      })

      return {
        recommendationId: recommendation.id,
        runId: runId || null,
        ...offeredWindow,
        ...sizedFor,
        ...llmResult
      }
    } catch (error) {
      logger.error('Failed to get nutrition recommendations', {
        error,
        recommendationId: recommendation.id
      })
      await prisma.nutritionRecommendation.update({
        where: { id: recommendation.id },
        data: { status: 'FAILED', runId: runId || undefined }
      })
      return {
        recommendationId: recommendation.id,
        runId: runId || null,
        status: 'error',
        message:
          error instanceof Error ? error.message : 'Internal error generating recommendations'
      }
    }
  },

  /**
   * Deterministic portion scaling with hard constraint enforcement.
   */
  async selectFromCatalog(
    context: any,
    scope: string,
    windowType?: string,
    targetOverrides?: {
      carbs?: number
      protein?: number
      kcal?: number
      durationHours?: number
      strategy?: string
    },
    preloadedCatalog?: any[]
  ) {
    const { targetContext, constraints, athlete } = context

    const window = findWindow(targetContext, windowType)

    const targetCarbs = resolveTargetCarbs(targetContext, window, targetOverrides?.carbs)
    const portions = resolvePortionCount(window, windowType, targetOverrides?.durationHours)
    const portionTarget = targetCarbs / portions
    const targetProtein = normalizeTarget(targetOverrides?.protein)
    const targetKcal = normalizeTarget(targetOverrides?.kcal)
    const resolvedWindowType = window?.type || windowType

    if (targetCarbs <= 0) return []

    const resolvedType = window?.type || windowType
    const mappedType = resolvedType ? mapWindowTypeToCatalogType(resolvedType) : undefined

    const candidates = preloadedCatalog
      ? mappedType
        ? preloadedCatalog.filter((template) => template.windowType === mappedType)
        : preloadedCatalog
      : await prisma.mealOptionCatalog.findMany({
          where: mappedType ? { windowType: mappedType } : {}
        })

    const strategy = targetOverrides?.strategy ?? window?.fuelingStrategy

    const options = candidates
      .map((template) => {
        if (!isTemplateAllowed(template, constraints, strategy)) return null

        const baseMacros = template.baseMacros as any
        const baseCarbs = Number(baseMacros?.carbs || 0)
        if (!Number.isFinite(baseCarbs) || baseCarbs <= 0) return null

        const templateIngredients = template.ingredients as any[]
        const fixed = getFixedPortion(templateIngredients)
        const scalableCarbs = baseCarbs - fixed.macros.carbs
        if (scalableCarbs <= 0) return null

        const requestedScaleFactor = (portionTarget - fixed.macros.carbs) / scalableCarbs
        if (requestedScaleFactor > 2.5 || requestedScaleFactor < 0.4) return null

        const carbCap = SITTING_CARB_CAP_PER_KG * athlete.weightKg
        let finalCarbs = Math.min(portionTarget, carbCap)
        const wholeUnit = getWholeUnit(templateIngredients, baseCarbs)
        let units = 0
        if (wholeUnit) {
          const limit = finalCarbs * portions
          // Rounded down: the target holds the gut limit and what the day has left
          units = Math.floor(limit / wholeUnit.carbs + 1e-9)
          const unitCarbs = units * wholeUnit.carbs
          if (!units || limit - unitCarbs > Math.max(limit * CARB_TOLERANCE, 5)) return null
          finalCarbs = unitCarbs / portions
        }
        const finalScaleFactor = (finalCarbs - fixed.macros.carbs) / scalableCarbs
        if (finalScaleFactor <= 0) return null
        const splitRequired = portionTarget > carbCap
        const postWorkoutDebtCarbs = Math.max(0, Math.round(targetCarbs - finalCarbs * portions))

        const ingredients = templateIngredients.map(({ macros, ...ingredient }) => ({
          ...ingredient,
          quantity:
            wholeUnit && isWholeUnit(ingredient)
              ? units
              : ingredient.isScalable || fixed.scaleAll
                ? roundQuantity(Number(ingredient.quantity || 0) * finalScaleFactor * portions)
                : portions > 1
                  ? roundQuantity(Number(ingredient.quantity || 0) * portions)
                  : ingredient.quantity
        }))

        const scaleMacro = (key: (typeof MACRO_KEYS)[number]) => {
          const scalable = Math.max(0, Number(baseMacros?.[key] || 0) - fixed.macros[key])
          return Math.round((fixed.macros[key] + scalable * finalScaleFactor) * portions)
        }

        return normalizeOptionShape({
          id: template.id,
          title: template.title,
          ingredients,
          totals: {
            carbs: scaleMacro('carbs'),
            protein: scaleMacro('protein'),
            fat: scaleMacro('fat'),
            kcal: scaleMacro('kcal')
          },
          scaleFactor: Number(finalScaleFactor.toFixed(4)),
          ...portionFields(portions, scaleMacro('carbs')),
          splitRequired,
          postWorkoutDebtCarbs,
          absorptionType: template.absorptionType,
          prepMinutes: template.prepMinutes,
          reasoningText: splitRequired
            ? `Capped to ${Math.round(carbCap)}g carbs for one sitting${athlete.weightIsAssumed ? ` (assuming ${athlete.weightKg}kg, as no weight is set)` : ''}; ${postWorkoutDebtCarbs}g remains to place elsewhere.`
            : undefined
        })
      })
      .filter(Boolean)

    const weights = getScoringWeights(resolvedWindowType)
    return (options as any[]).sort((a, b) => {
      const score = (candidate: any) => {
        const carbsDiff =
          Math.abs((candidate?.totals?.carbs || 0) - targetCarbs) / Math.max(targetCarbs, 1)
        const proteinDiff = targetProtein
          ? Math.abs((candidate?.totals?.protein || 0) - targetProtein) / Math.max(targetProtein, 1)
          : 0
        const kcalDiff = targetKcal
          ? Math.abs((candidate?.totals?.kcal || 0) - targetKcal) / Math.max(targetKcal, 1)
          : 0
        const prepPenalty = Number(candidate?.prepMinutes || 0) / 120
        return (
          carbsDiff * weights.carbs +
          proteinDiff * weights.protein +
          kcalDiff * weights.kcal +
          prepPenalty * 0.02
        )
      }

      return score(a) - score(b)
    })
  },

  async generateLlmRecommendation(
    userId: string,
    date: Date,
    context: any,
    scope: string,
    windowType?: string,
    targetOverrides?: { carbs?: number; protein?: number; kcal?: number; fat?: number }
  ) {
    const { targetContext, constraints, athlete } = context
    const window = findWindow(targetContext, windowType)

    const dayRemaining = getDayRemainingCarbs(targetContext)
    const portions = resolvePortionCount(window, windowType)
    const carbCap = SITTING_CARB_CAP_PER_KG * athlete.weightKg
    const targetCarbs = Math.min(
      resolveTargetCarbs(targetContext, window, targetOverrides?.carbs),
      Math.floor(carbCap * portions)
    )

    const targetProtein =
      normalizeTarget(targetOverrides?.protein) ?? normalizeTarget(window?.targetProtein)
    const targetKcal = normalizeTarget(targetOverrides?.kcal) ?? normalizeTarget(window?.targetKcal)
    const targetFat = normalizeTarget(targetOverrides?.fat) ?? normalizeTarget(window?.targetFat)
    const resolvedWindowType = window?.type || windowType || 'General'

    // Nothing to eat here, so there is nothing to ask the model for
    if (targetCarbs <= 0 && !targetProtein) return buildRecommendationResult('llm', [])

    const portionNote =
      portions > 1
        ? `\n- This is fuel during a workout: ${portions} equal portions, one per hour, of about ${Math.round(targetCarbs / portions)}g carbohydrate each. Totals and quantities are for all portions together.`
        : ''

    const buildPrompt = (repairNote?: string) => `You are an elite sports performance nutritionist.
Generate 3 personalized meal options for an endurance athlete based on their current metabolic window.

ATHLETE CONTEXT:
- Weight: ${athlete.weightIsAssumed ? 'unknown (do not state or assume a body weight)' : `${athlete.weightKg}kg`}
- Target Carbs for this window: ${targetCarbs}g
- Target Protein for this window: ${targetProtein ?? 'not specified'}g
- Target Fat for this window: ${targetFat ?? 'not specified'}g
- Target Calories for this window: ${targetKcal ?? 'not specified'} kcal
- Window Type: ${resolvedWindowType}
- Carbohydrate remaining in the athlete's day: ${dayRemaining ?? 'not specified'}g${portionNote}
- Current Tank: ${targetContext?.currentTank?.percentage ?? 0}% (${targetContext?.currentTank?.advice || 'No advice available'})${
      window?.fuelingStrategy === 'LOW_FIBER_LIQUID'
        ? '\n- Low-fiber, liquid fueling is required for this window: only low-fiber food and drinks, and before a session only drinks.'
        : ''
    }

CONSTRAINTS (MUST FOLLOW):
- Dietary Profile: ${joinOrNone(constraints.dietaryProfile)}
- Allergies: ${joinOrNone(constraints.foodAllergies)}
- Intolerances: ${joinOrNone(constraints.foodIntolerances)}
- Exclusions: ${joinOrNone(constraints.lifestyleExclusions)}

GUIDELINES:
1. Provide exact portions in grams (g) or milliliters (ml).
2. Ensure totals match targets with priority order:
   - For DAILY_BASE: carbs + protein first, kcal second.
   - For PRE/INTRA/POST: carbs first, protein second, kcal third.
3. Carbohydrate totals must be within 20% of the target. Do not exceed the day's remaining carbohydrate.
4. Choose the appropriate absorption type (RAPID, FAST, BALANCED, DENSE, HYPER_LOAD) based on the window.
5. Never put more than ${Math.floor(carbCap)}g carbohydrate into one ${portions > 1 ? 'portion' : 'meal'}.
6. Meal titles must be plain dish names only.
   - Do NOT include list labels or prefixes such as "Option 1:", "Option 2 -", "Daily Base:", "Meal 1:", or equivalents in any language.
7. Use "items" for ingredient rows and keep them suitable for a future grocery list aggregation flow.
8. No ingredient may contain anything listed under Dietary Profile, Allergies, Intolerances or Exclusions. When a product often holds traces of an allergen, name the version without it.
9. Meet the targets with ordinary food and drinks: no medication, no caffeine pills, no weight loss products, and no words that praise eating less.
${repairNote ? `\nCORRECTION REQUIRED: ${repairNote}\n` : ''}
Return the options in a structured JSON format.`

    const requestOptions = async (repairNote?: string) => {
      const result = await generateStructuredAnalysis<any>(
        buildPrompt(repairNote),
        recommendationSchema,
        'flash',
        {
          userId,
          operation: 'meal_recommendation',
          entityType: 'Nutrition',
          entityId: undefined
        }
      )
      return Array.isArray(result?.options) ? result.options : []
    }

    /**
     * The model is told the constraints but nothing guarantees it honoured them, so anything that
     * names an excluded food or lands far from the target is discarded rather than shown.
     */
    const screen = (options: any[]) =>
      options
        .map((option) => normalizeOptionShape(option))
        .filter((option) => !violatesConstraints(option, constraints))
        .filter(
          (option) =>
            !missesTarget(option, targetCarbs, dayRemaining, Math.floor(carbCap) * portions)
        )
        .map((option) => ({
          ...withSafeSubstitutions(option, constraints),
          ...portionFields(portions, Number(option.totals.carbs))
        }))

    try {
      let accepted = screen(await requestOptions())

      if (accepted.length === 0) {
        // One repair attempt, naming what went wrong, before giving up.
        accepted = screen(
          await requestOptions(
            `The previous response was rejected. Every option must avoid ${joinOrNone([
              ...toStringArray(constraints.dietaryProfile),
              ...toStringArray(constraints.foodAllergies),
              ...toStringArray(constraints.foodIntolerances),
              ...toStringArray(constraints.lifestyleExclusions)
            ])} and land within 20% of ${targetCarbs}g carbohydrate.`
          )
        )
      }

      if (accepted.length === 0) {
        logger.error('LLM meal recommendations failed validation', {
          userId,
          windowType: resolvedWindowType,
          targetCarbs
        })
        return {
          status: 'error',
          reason: 'NO_MATCH',
          message: 'Could not generate a meal that fits your targets and dietary constraints.'
        }
      }

      return buildRecommendationResult('llm', accepted)
    } catch (error) {
      logger.error('Failed to generate LLM recommendation', { error })
      return {
        status: 'error',
        message: 'Failed to generate AI recommendation'
      }
    }
  }
}
