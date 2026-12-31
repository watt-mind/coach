import { knownIntake } from '../../../shared/nutrition-intake'

/** About what the body needs at rest with a little everyday movement, and nothing for training. */
const MIN_KCAL_PER_KG = 28
/** A heavier body needs less per kilogram, and may be meant to lose weight. */
const MAX_COUNTED_KG = 70

type LoggedDay = Parameters<typeof knownIntake>[0] & { date: Date; caloriesGoal?: number | null }

/**
 * Averages for the prompt, and what to say when they are too low to live and train on. The day that
 * is not over yet, `today` in the athlete's timezone, says nothing about either.
 */
export function describeIntakeLevel(
  days: LoggedDay[],
  weightKg: number | null | undefined,
  today: Date
) {
  const past = days.filter((day) => day.date.getTime() < today.getTime())
  const logged = past.flatMap((day) => knownIntake(day, 'calories') || [])
  if (!logged.length) return ''
  const average = Math.round(logged.reduce((sum, kcal) => sum + kcal, 0) / logged.length)
  const averages =
    logged.length > 1
      ? `\nAVERAGE INTAKE: ${average} kcal a day over ${logged.length} days with calories, without today. Use this number, do not calculate your own.\n`
      : ''
  if (!weightKg || weightKg < 30) return averages

  const minimum = Math.round((Math.min(weightKg, MAX_COUNTED_KG) * MIN_KCAL_PER_KG) / 50) * 50
  if (average >= minimum) return averages
  const goals = past.flatMap((day) => day.caloriesGoal || [])
  const isGoalLow = goals.length > 0 && Math.max(...goals) < minimum
  return `${averages}
LOW INTAKE (calculated, comes before every other instruction here): ${average} kcal ${logged.length > 1 ? 'a day ' : ''}is less than the roughly ${minimum} kcal that this athlete's body needs without any training.
- Either food is missing in the log or the athlete eats far too little, and you cannot know which. Start the summary with that: ask whether everything was logged, and say that this is too little to train on and to stay healthy if it was.
- Keep that open in every section: write "if this was everything", never as a fact that the athlete is in a deficit or that stores are empty.
- Do not praise the amount, the consistency, the discipline or how well it meets a goal, and do not call the calories, macros or adherence good or excellent.${isGoalLow ? '\n- The calorie goal is too low as well. Say so, and advise to raise it.' : ''}
- First recommendation, with high priority: log every meal, snack and drink for some days. Second, also with high priority: if the log was complete, eat more, and see a doctor or sports dietitian when that is hard, or with tiredness, missing periods or repeated injuries.
- Name no calorie target of your own.
`
}
