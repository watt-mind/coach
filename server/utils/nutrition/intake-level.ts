import { knownIntake } from '../../../shared/nutrition-intake'

/** About what the body needs at rest with a little everyday movement, and nothing for training. */
const MIN_KCAL_PER_KG = 28
/** A heavier body needs less per kilogram, and may be meant to lose weight. */
const MAX_COUNTED_KG = 70

type LoggedDay = Parameters<typeof knownIntake>[0] & { caloriesGoal?: number | null }

/** Averages for the prompt, and what to say when they are too low to live and train on. */
export function describeIntakeLevel(days: LoggedDay[], weightKg: number | null | undefined) {
  const logged = days.flatMap((day) => knownIntake(day, 'calories') || [])
  if (!logged.length) return ''
  const average = Math.round(logged.reduce((sum, kcal) => sum + kcal, 0) / logged.length)
  const averages =
    logged.length > 1
      ? `\nAVERAGE INTAKE: ${average} kcal a day over ${logged.length} days with calories. Use this number, do not calculate your own.\n`
      : ''
  if (!weightKg || weightKg < 30) return averages

  const minimum = Math.round((Math.min(weightKg, MAX_COUNTED_KG) * MIN_KCAL_PER_KG) / 50) * 50
  if (average >= minimum) return averages
  const goals = days.flatMap((day) => day.caloriesGoal || [])
  const isGoalLow = goals.length > 0 && Math.max(...goals) < minimum
  return `${averages}
LOW INTAKE (calculated, comes before every other instruction here): ${average} kcal ${logged.length > 1 ? 'a day ' : ''}is less than the roughly ${minimum} kcal that this athlete's body needs without any training.
- Either food is missing in the log or the athlete eats far too little. Start the summary with that: ask whether everything was logged, and say that this is too little to train on and to stay healthy if it was.
- Do not praise the amount, the consistency, the discipline or how well it meets a goal, and do not call the calories, macros or adherence good or excellent.${isGoalLow ? '\n- The calorie goal is too low as well. Say so, and advise to raise it.' : ''}
- The first recommendation, with high priority, is to eat more if the log is complete, and to see a doctor or sports dietitian when that is hard, or with tiredness, missing periods or repeated injuries.
`
}
