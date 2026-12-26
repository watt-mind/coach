import { addMinutes } from 'date-fns'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { DEFAULT_MEAL_TIMES, mealTypeForSlotName, type MealType } from '../../shared/meal-slot'
import { mayLackStartTime } from '../../shared/undated-start'

// A time without an offset, as Yazio sends it, is the athlete's local time
const LOCAL_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

export function parseItemTime(value: string | Date, timezone: string): Date {
  if (typeof value !== 'string') return new Date(value)
  const normalized = value.replace(' ', 'T')
  return LOCAL_DATETIME_RE.test(value) ? fromZonedTime(normalized, timezone) : new Date(normalized)
}

export type WindowType =
  'PRE_WORKOUT' | 'INTRA_WORKOUT' | 'POST_WORKOUT' | 'TRANSITION' | 'DAILY_BASE' | 'WORKOUT_EVENT'

export interface TimelineItem {
  id: string
  name: string
  calories?: number
  protein?: number
  carbs?: number
  fat?: number
  logged_at?: string
  source?: string
}

export interface FuelingTimelineWindow {
  type: WindowType
  startTime: Date
  endTime: Date
  targetCarbs: number
  targetProtein: number
  targetFat: number
  targetFluid?: number
  targetSodium?: number
  targetKcal?: number
  description: string
  items: any[]
  plannedWorkoutId?: string
  workoutTitle?: string
  workout?: any // The full PlannedWorkout object
  workouts?: any[] // Array of associated workouts
  workoutIds?: string[] // Array of associated workout IDs
  fuelState?: number
  supplements?: string[]
  meals?: string[]
}

export interface TimelineOptions {
  preWorkoutWindow: number // minutes
  postWorkoutWindow: number // minutes
  baseProteinPerKg: number
  baseFatPerKg: number
  weight: number
  mealPattern?: { name: string; time: string }[]
  timezone: string
  mergeWindows?: boolean
}

export function getWorkoutDate(workout: any, timezone: string): number {
  const d = new Date(workout.date)
  if (isNaN(d.getTime())) {
    return 0
  }

  // Planned rows have a `completed` field, Workout rows don't. Any other row happened, so its
  // timestamp is trusted. Midnight UTC on a planned row is a date without a time, and it can be one
  // on an old hand-made row where it is midnight for the athlete too.
  const isPlanned =
    workout.source === 'planned' || workout.completed === false || workout.completed === null
  const isCompleted = workout.status === 'completed' || !isPlanned
  const hasTime = d.getUTCHours() !== 0 || d.getUTCMinutes() !== 0 || d.getUTCSeconds() !== 0

  const isInstant =
    hasTime ||
    (workout.completed === undefined &&
      !workout.startTime &&
      !(mayLackStartTime(workout) && formatInTimeZone(d, timezone, 'HH:mm') === '00:00'))

  if (isCompleted && isInstant) {
    return d.getTime()
  }

  if (workout.startTime) {
    if (
      workout.startTime instanceof Date ||
      (typeof workout.startTime === 'string' && workout.startTime.includes('T'))
    ) {
      // If it's already a full date, return it
      const sd = new Date(workout.startTime)
      if (!isNaN(sd.getTime())) return sd.getTime()
    }
  }

  let h = 10
  let m = 0

  if (workout.startTime) {
    // If startTime is HH:mm string
    if (typeof workout.startTime === 'string' && workout.startTime.includes(':')) {
      const [sh, sm] = workout.startTime.split(':').map(Number)
      h = sh || 0
      m = sm || 0
    }
  }

  // Use UTC components of the base date to ensure we stay on the intended calendar day
  // This handles dates like "2026-02-11T00:00:00Z" correctly regardless of local timezone
  const dateStr = d.toISOString().split('T')[0]
  const hh = String(h).padStart(2, '0')
  const mm = String(m).padStart(2, '0')

  try {
    return fromZonedTime(`${dateStr}T${hh}:${mm}:00`, timezone).getTime()
  } catch (e) {
    return new Date(`${dateStr}T${hh}:${mm}:00Z`).getTime()
  }
}

/** A workout the athlete skipped needs no fuel. */
export function isSkippedWorkout(workout: any): boolean {
  return workout.status === 'skipped' || workout.completionStatus === 'SKIPPED'
}

export function hasMissingPlannedWorkoutStartTime(workout: any): boolean {
  if (!workout || workout.type === 'Rest' || workout.type === 'Note') return false
  if (isSkippedWorkout(workout)) return false

  const source = String(workout.source || '').toLowerCase()
  const isCompleted =
    source === 'completed' ||
    source === 'intervals' ||
    workout.status === 'completed' ||
    workout.status === 'completed_plan'

  if (isCompleted || source !== 'planned') {
    return false
  }

  const startTime = workout.startTime
  if (startTime == null) return true

  if (typeof startTime === 'string') {
    const trimmed = startTime.trim()
    if (!trimmed) return true

    if (/^00:00(?::00(?:\.\d{1,3})?)?$/.test(trimmed)) return true

    if (trimmed.includes(':')) {
      const [hRaw, mRaw, sRaw] = trimmed.split(':')
      const h = Number(hRaw)
      const m = Number(mRaw)
      const s = Number((sRaw || '0').split('.')[0])
      if (
        Number.isFinite(h) &&
        Number.isFinite(m) &&
        Number.isFinite(s) &&
        h === 0 &&
        m === 0 &&
        s === 0
      ) {
        return true
      }
    }

    if (trimmed.includes('T')) {
      const parsed = new Date(trimmed)
      if (!isNaN(parsed.getTime())) {
        const isMidnight =
          parsed.getUTCHours() === 0 && parsed.getUTCMinutes() === 0 && parsed.getUTCSeconds() === 0
        if (isMidnight) return true
      }
    }
  }

  if (startTime instanceof Date) {
    return (
      startTime.getUTCHours() === 0 &&
      startTime.getUTCMinutes() === 0 &&
      startTime.getUTCSeconds() === 0
    )
  }

  return false
}

export function countPlannedWorkoutsWithMissingStartTime(workouts: any[]): number {
  if (!Array.isArray(workouts) || workouts.length === 0) return 0
  return workouts.reduce(
    (count, workout) => count + (hasMissingPlannedWorkoutStartTime(workout) ? 1 : 0),
    0
  )
}

export function getPlannedWorkoutsWithMissingStartTime(workouts: any[]): any[] {
  if (!Array.isArray(workouts) || workouts.length === 0) return []
  return workouts.filter(hasMissingPlannedWorkoutStartTime)
}

/**
 * Maps nutrition record and planned workouts to a unified timeline.
 * Relies on server-provided fuelingPlan for windows and targets.
 */
export function mapNutritionToTimeline(
  nutritionRecord: any,
  workouts: any[],
  options: TimelineOptions
): FuelingTimelineWindow[] {
  const trainingWorkouts = workouts.filter((w) => w.type !== 'Rest' && !isSkippedWorkout(w))
  const dateStr =
    nutritionRecord.date instanceof Date
      ? nutritionRecord.date.toISOString().split('T')[0]
      : nutritionRecord.date.split('T')[0]
  const dayStart = fromZonedTime(`${dateStr}T00:00:00`, options.timezone)
  const dayEnd = fromZonedTime(`${dateStr}T23:59:59`, options.timezone)
  const fuelingPlan = nutritionRecord.fuelingPlan

  let baseTimeline: FuelingTimelineWindow[] =
    fuelingPlan?.windows?.map((w: any) => {
      // 1. Find associated workout
      // First priority: Exact ID match
      let workout = trainingWorkouts.find((work) => w.plannedWorkoutId === work.id)

      // Second priority: Closest proximity for INTRA/TRANSITION windows
      if (
        !workout &&
        (w.type === 'INTRA_WORKOUT' ||
          w.type === 'TRANSITION' ||
          w.type === 'PRE_WORKOUT' ||
          w.type === 'POST_WORKOUT')
      ) {
        const wStart = new Date(w.startTime).getTime()
        const matches = trainingWorkouts
          .map((work) => ({
            work,
            diff: Math.abs(wStart - getWorkoutDate(work, options.timezone))
          }))
          .filter((m) => m.diff < 60 * 60 * 1000) // Must be within 1 hour
          .sort((a, b) => a.diff - b.diff)

        workout = matches[0]?.work
      }

      return {
        ...w,
        startTime: new Date(w.startTime),
        endTime: new Date(w.endTime),
        workout,
        workouts: workout ? [workout] : [],
        workoutTitle: w.workoutTitle || workout?.title,
        items: [],
        workoutIds: workout ? [workout.id] : w.plannedWorkoutId ? [w.plannedWorkoutId] : []
      }
    }) || []

  // 1.5. Merge Closely Timed Windows if requested
  if (options.mergeWindows) {
    const groups: FuelingTimelineWindow[] = []
    // Sort by start time to process chronologically
    baseTimeline.sort((a, b) => a.startTime.getTime() - b.startTime.getTime())

    baseTimeline.forEach((window) => {
      // Find an existing group of the same type that is "nearby"
      const match = groups.find((g) => {
        if (g.type !== window.type) return false

        const gapStart = Math.abs(window.startTime.getTime() - g.endTime.getTime())
        const gapEnd = Math.abs(g.startTime.getTime() - window.endTime.getTime())
        const overlaps = window.startTime < g.endTime && window.endTime > g.startTime

        return overlaps || gapStart < 20 * 60000 || gapEnd < 20 * 60000
      })

      if (match) {
        // Merge into existing group
        match.startTime = new Date(Math.min(match.startTime.getTime(), window.startTime.getTime()))
        match.endTime = new Date(Math.max(match.endTime.getTime(), window.endTime.getTime()))
        match.targetCarbs += window.targetCarbs
        match.targetProtein += window.targetProtein
        match.targetFat += window.targetFat
        for (const target of ['targetFluid', 'targetSodium', 'targetKcal'] as const) {
          if (match[target] == null && window[target] == null) continue
          match[target] = (match[target] ?? 0) + (window[target] ?? 0)
        }
        if (window.supplements?.length) {
          match.supplements = [...new Set([...(match.supplements ?? []), ...window.supplements])]
        }

        // Aggregate workouts
        if (window.workouts) {
          if (!match.workouts) match.workouts = []
          window.workouts.forEach((w) => {
            if (!match.workouts!.find((mw) => mw.id === w.id)) match.workouts!.push(w)
          })
        }

        // Aggregate workout IDs
        if (window.workoutIds) {
          if (!match.workoutIds) match.workoutIds = []
          window.workoutIds.forEach((id) => {
            if (!match.workoutIds!.includes(id)) match.workoutIds!.push(id)
          })
        }

        // Aggregate Titles (uniquely)
        if (window.workoutTitle) {
          const parts = match.workoutTitle?.split(' & ') || []
          if (!parts.includes(window.workoutTitle)) {
            parts.push(window.workoutTitle)
            match.workoutTitle = parts.join(' & ')
          }
        }
      } else {
        // Start a new group
        groups.push({ ...window })
      }
    })
    baseTimeline = groups
  }

  // 2. Inject WORKOUT_EVENT markers
  const timelineWithEvents: FuelingTimelineWindow[] = []
  const injectedEventIds = new Set<string>()

  baseTimeline.sort((a, b) => a.startTime.getTime() - b.startTime.getTime())

  baseTimeline.forEach((window) => {
    // For INTRA/TRANSITION windows, we inject the physical event markers immediately before them
    if (
      (window.type === 'INTRA_WORKOUT' || window.type === 'TRANSITION') &&
      window.workouts?.length
    ) {
      // Sort workouts by start time within this window
      const sortedWorkouts = [...window.workouts].sort(
        (a, b) => getWorkoutDate(a, options.timezone) - getWorkoutDate(b, options.timezone)
      )

      sortedWorkouts.forEach((w) => {
        if (!injectedEventIds.has(w.id)) {
          const workoutStartTime = new Date(getWorkoutDate(w, options.timezone))
          timelineWithEvents.push({
            type: 'WORKOUT_EVENT',
            startTime: workoutStartTime,
            endTime: addMinutes(workoutStartTime, (w.durationSec || 3600) / 60),
            targetCarbs: 0,
            targetProtein: 0,
            targetFat: 0,
            description: w.title,
            workout: w,
            workouts: [w],
            items: []
          })
          injectedEventIds.add(w.id)
        }
      })
    }
    timelineWithEvents.push(window)
  })

  // 3. Every other workout still needs its event: PRE/POST windows alone don't show the session
  // (a short one gets no intra window)
  trainingWorkouts.forEach((workout) => {
    if (!injectedEventIds.has(workout.id)) {
      const workoutStart = new Date(getWorkoutDate(workout, options.timezone))
      const eventWindow: FuelingTimelineWindow = {
        type: 'WORKOUT_EVENT',
        startTime: workoutStart,
        endTime: addMinutes(workoutStart, (workout.durationSec || 3600) / 60),
        targetCarbs: 0,
        targetProtein: 0,
        targetFat: 0,
        description: workout.title,
        workout: workout,
        workouts: [workout],
        items: []
      }
      injectedEventIds.add(workout.id)

      // Find insertion point
      const insertIdx = timelineWithEvents.findIndex((w) => w.startTime > workoutStart)
      if (insertIdx === -1) {
        timelineWithEvents.push(eventWindow)
      } else {
        timelineWithEvents.splice(insertIdx, 0, eventWindow)
      }
    }
  })

  // 4. Add Daily Base gaps and assign scheduled meals to all windows.
  // The fueling plan now supplies real DAILY_BASE windows; synthesizing gap fillers on top of them
  // would render an empty baseline block between every real meal, so gap filling is only used when
  // the plan has no baseline windows of its own.
  const planHasBaseWindows = timelineWithEvents.some((w) => w.type === 'DAILY_BASE')
  const finalTimeline: FuelingTimelineWindow[] = []
  let lastTime = dayStart

  const assignMealsToWindow = (window: FuelingTimelineWindow) => {
    const windowMeals = (options.mealPattern || []).filter((m) => {
      try {
        const mTime = fromZonedTime(`${dateStr}T${m.time}:00`, options.timezone)
        return mTime >= window.startTime && mTime < window.endTime
      } catch (e) {
        return false
      }
    })
    window.meals = windowMeals.map((m) => m.name)
  }

  timelineWithEvents.forEach((window) => {
    if (!planHasBaseWindows && window.startTime > lastTime) {
      const gapWindow: FuelingTimelineWindow = {
        type: 'DAILY_BASE',
        startTime: lastTime,
        endTime: window.startTime,
        targetCarbs: 0,
        targetProtein: 0,
        targetFat: 0,
        description: '',
        items: []
      }
      assignMealsToWindow(gapWindow)
      gapWindow.description =
        gapWindow.meals && gapWindow.meals.length > 0
          ? gapWindow.meals.join(' & ')
          : 'Daily baseline'
      finalTimeline.push(gapWindow)
    }

    // Also assign meals to the actual window (PRE/INTRA/POST/EVENT)
    assignMealsToWindow(window)
    finalTimeline.push(window)
    lastTime = window.endTime
  })

  if (!planHasBaseWindows && lastTime < dayEnd) {
    const gapWindow: FuelingTimelineWindow = {
      type: 'DAILY_BASE',
      startTime: lastTime,
      endTime: dayEnd,
      targetCarbs: 0,
      targetProtein: 0,
      targetFat: 0,
      description: '',
      items: []
    }
    assignMealsToWindow(gapWindow)
    gapWindow.description =
      gapWindow.meals && gapWindow.meals.length > 0 ? gapWindow.meals.join(' & ') : 'Daily baseline'
    finalTimeline.push(gapWindow)
  }

  // 5. Slot logged items
  const meals = ['breakfast', 'lunch', 'dinner', 'snacks']
  const allLoggedItems: any[] = []

  meals.forEach((meal) => {
    if (Array.isArray(nutritionRecord[meal])) {
      allLoggedItems.push(
        ...nutritionRecord[meal].map((item: any) => ({ ...item, meal, isSynthetic: false }))
      )
    }
  })

  // Nothing logged yet: carry the plan's amounts, marked as planned and without a name of their own
  if (fuelingPlan?.windows && allLoggedItems.length === 0) {
    fuelingPlan.windows.forEach((w: any) => {
      if (w.targetCarbs > 0) {
        allLoggedItems.push({
          name: w.slotName || '',
          carbs: w.targetCarbs,
          logged_at: w.startTime,
          isSynthetic: true
        })
      }
    })
  } else if (allLoggedItems.length === 0 && (nutritionRecord.carbsGoal || 0) > 0) {
    const pattern =
      options.mealPattern && options.mealPattern.length > 0
        ? options.mealPattern
        : [
            { name: 'Breakfast', time: '08:00' },
            { name: 'Lunch', time: '13:00' },
            { name: 'Dinner', time: '19:00' }
          ]
    pattern.forEach((p: any) => {
      allLoggedItems.push({
        name: p.name,
        carbs: Math.round((nutritionRecord.carbsGoal || 300) / pattern.length),
        logged_at: fromZonedTime(`${dateStr}T${p.time}:00`, options.timezone).toISOString(),
        isSynthetic: true
      })
    })
  }

  allLoggedItems.forEach((item) => {
    let itemTime: Date | null = null
    const timeVal = item.logged_at || item.date

    if (timeVal) {
      try {
        if (typeof timeVal === 'string' && /^\d{2}:\d{2}$/.test(timeVal)) {
          itemTime = fromZonedTime(`${dateStr}T${timeVal}:00`, options.timezone)
        } else {
          itemTime = parseItemTime(timeVal, options.timezone)
        }
      } catch (e) {
        // ignore error
      }
    }

    if (itemTime && !isNaN(itemTime.getTime())) {
      const slottable = finalTimeline.filter((w) => w.type !== 'WORKOUT_EVENT')
      let window = slottable.find((w) => itemTime! >= w.startTime && itemTime! < w.endTime)

      // Without gap-filler windows the day is no longer wall-to-wall, so an item logged between
      // windows would otherwise vanish from the timeline. Attach it to the closest one instead.
      if (!window && slottable.length > 0) {
        window = slottable.reduce((closest, candidate) => {
          const distance = (w: FuelingTimelineWindow) =>
            itemTime! < w.startTime
              ? w.startTime.getTime() - itemTime!.getTime()
              : itemTime!.getTime() - w.endTime.getTime()
          return distance(candidate) < distance(closest) ? candidate : closest
        })
      }

      const pattern = options.mealPattern || []
      window = windowOfMeal(slottable, window, item, (meal) => {
        const slot = pattern.find((p) => mealOfSlot(p.name) === meal)
        return fromZonedTime(
          `${dateStr}T${slot?.time || DEFAULT_MEAL_TIMES[meal]}:00`,
          options.timezone
        )
      })

      if (window) window.items.push({ ...item, _heuristic_time: itemTime.toISOString() })
    } else {
      if (item.meal === 'breakfast') {
        const first = finalTimeline.find((w) => w.type === 'DAILY_BASE')
        if (first) first.items.push(item)
      } else if (item.meal === 'dinner') {
        const last = [...finalTimeline].reverse().find((w) => w.type === 'DAILY_BASE')
        if (last) last.items.push(item)
      } else {
        const middle = finalTimeline.find(
          (w) => w.type === 'DAILY_BASE' && w.startTime.getHours() > 10
        )
        if (middle) middle.items.push(item)
        else if (finalTimeline[0]) finalTimeline[0].items.push(item)
      }
    }
  })

  return finalTimeline
}

/** Only what the athlete logged. Planned amounts share the item list when nothing is logged yet. */
export const loggedItems = (items: any[] = []) => items.filter((item) => !item.isSynthetic)

const sumCarbs = (items: any[]) => items.reduce((sum, item) => sum + (Number(item.carbs) || 0), 0)

export const loggedCarbs = (window: { items?: any[] }) => sumCarbs(loggedItems(window.items))

/** The carbs planned for a window: its target, or its share of the day where it has none. */
export const plannedCarbs = (window: { targetCarbs?: number; items?: any[] }) =>
  window.targetCarbs || sumCarbs((window.items || []).filter((item) => item.isSynthetic))

/** What the app calls the meals in its other languages, which athletes also name their slots. */
const TRANSLATED_MEALS: Record<MealType, string[]> = {
  breakfast: [
    'frühstück',
    'desayuno',
    'petit-déjeuner',
    'reggeli',
    'colazione',
    '朝食',
    'ontbijt',
    'завтрак',
    '早餐'
  ],
  lunch: ['mittagessen', 'comida', 'déjeuner', 'ebéd', 'pranzo', '昼食', 'обед', '午餐'],
  dinner: ['abendessen', 'cena', 'dîner', 'vacsora', '夕食', 'avondeten', 'ужин', '晚餐'],
  snacks: ['tentempiés', 'collations', 'kisétkezések', 'spuntini', '間食', 'перекусы', '加餐']
}

function mealOfSlot(name: unknown): MealType | null {
  const written = String(name || '')
    .trim()
    .toLowerCase()
  const translated = (Object.keys(TRANSLATED_MEALS) as MealType[]).find((meal) =>
    TRANSLATED_MEALS[meal].includes(written)
  )
  return translated ?? mealTypeForSlotName(name)
}

/** Where the meal chosen for an entry belongs, when its time points somewhere else. */
function windowOfMeal(
  windows: FuelingTimelineWindow[],
  timed: FuelingTimelineWindow | undefined,
  item: any,
  scheduledAt: (meal: MealType) => Date
) {
  if (item.isSynthetic || item.entryType === 'HYDRATION' || !item.meal) return timed
  const slotNames = (w: FuelingTimelineWindow) =>
    [...(w.meals || []), (w as any).slotName].filter(Boolean)
  const mealsOf = (w: FuelingTimelineWindow) => slotNames(w).map(mealOfSlot).filter(Boolean)

  if (timed) {
    if (mealsOf(timed).includes(item.meal)) return timed
    // Food added around a session stays with it, unless the athlete chose the meal of a slot
    const hasChosenSlot =
      item.mealChosen &&
      windows.some((w) => w.type === 'DAILY_BASE' && mealsOf(w).includes(item.meal))
    if (timed.type !== 'DAILY_BASE' && mealsOf(timed).length === 0 && !hasChosenSlot) return timed
  }

  // A snack is eaten at any time, so it does not move to a snack slot from the time it was eaten
  if (item.meal === 'snacks') return timed

  const at = scheduledAt(item.meal).getTime()
  const distance = (w: FuelingTimelineWindow) =>
    Math.max(w.startTime.getTime() - at, at - w.endTime.getTime(), 0)
  const named = windows.filter((w) => mealsOf(w).includes(item.meal))
  if (named.length > 0) return named.sort((a, b) => distance(a) - distance(b))[0]
  // A slot whose name tells no meal can be the chosen one
  if (timed && slotNames(timed).length > 0 && mealsOf(timed).length === 0) return timed
  return windows.find((w) => w.type === 'DAILY_BASE' && distance(w) === 0) ?? timed
}

/** The meal a new entry goes under when it is added from a fueling window. */
export function mealTypeForWindow(window: { type?: string; meals?: string[] }) {
  if (window.meals?.length) {
    return mealOfSlot(window.meals[0]) ?? 'snacks'
  }
  if (window.type === 'PRE_WORKOUT') return 'breakfast'
  if (window.type === 'POST_WORKOUT') return 'lunch'
  return 'snacks'
}

/** Carbohydrate in one gel, the usual portion during a session. */
const INTRA_PORTION_G = 30

/**
 * Splits the carbohydrate of a session into portions of a gel, spread evenly over its duration.
 * The last portion holds what is left, so that the portions add up to the target.
 */
export function intraWorkoutPortions(
  targetCarbs: number,
  durationMin: number
): { minute: number; grams: number }[] {
  const total = Math.round(targetCarbs)
  if (!(total > 0) || !(durationMin > 0)) return []

  const count = Math.ceil(total / INTRA_PORTION_G)
  const interval = durationMin / (count + 1)
  // Times to remember, as long as that keeps the portions apart
  const step = interval >= 10 ? 5 : 1
  return Array.from({ length: count }, (_, index) => ({
    minute: Math.round((interval * (index + 1)) / step) * step,
    grams: Math.min(INTRA_PORTION_G, total - index * INTRA_PORTION_G)
  }))
}
