import { useTranslate } from '@tolgee/vue'

type NamedWindow = {
  type: string
  slotName?: string | null
  windowKey?: string | null
  meals?: string[]
  workoutTitle?: string | null
  workout?: { title?: string } | null
}

const MEAL_KEYS: Record<string, string> = {
  breakfast: 'meal_breakfast',
  lunch: 'meal_lunch',
  dinner: 'meal_dinner',
  supper: 'meal_dinner',
  snack: 'meal_snacks',
  snacks: 'meal_snacks'
}

const WINDOW_KEYS: Record<string, string> = {
  PRE_WORKOUT: 'window_pre',
  INTRA_WORKOUT: 'window_intra',
  POST_WORKOUT: 'window_post',
  TRANSITION: 'window_transition',
  DAILY_BASE: 'window_daily_base'
}

/** The name of a fueling window in the athlete's language: the meal, or its place in training. */
export const useFuelingWindowName = () => {
  const { t } = useTranslate('nutrition')

  // Slots the athlete named stay as written.
  const mealName = (name: string) => {
    const key = MEAL_KEYS[name.trim().toLowerCase()]
    return key ? t.value(key) : name
  }

  const slotNames = (window: NamedWindow) => {
    if (window.slotName) return [window.slotName]
    if (window.meals?.length) return window.meals
    const slug = (window.windowKey || window.type).match(/^DAILY_BASE:(.+)$/)?.[1]
    return slug && slug in MEAL_KEYS ? [slug] : []
  }

  const windowName = (window: NamedWindow, { withWorkout = true } = {}) => {
    // Meals of a stored plan carry the whole key as type: `DAILY_BASE:lunch`, `PRE_WORKOUT#1`.
    const kind = window.type.split(/[:#]/)[0]!
    if (kind === 'DAILY_BASE') {
      return slotNames(window).map(mealName).join(' & ') || t.value('window_daily_base')
    }

    const key = WINDOW_KEYS[kind]
    const meals = window.meals?.map(mealName).join(' & ')
    const type = key ? t.value(key) : enumLabel(kind)
    const name = meals ? `${type} (${meals})` : type
    const workout = window.workoutTitle || window.workout?.title
    return withWorkout && workout && kind !== 'TRANSITION' ? `${name}: ${workout}` : name
  }

  return { windowName }
}
