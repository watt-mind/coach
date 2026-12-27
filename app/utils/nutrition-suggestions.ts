/**
 * The fallback "Coach Suggests" line for a fueling window with nothing logged.
 *
 * This is the one place in the nutrition UI that names specific foods without going through
 * `mealRecommendationService`, which filters on the athlete's dietary profile, allergies and
 * intolerances. Naming a bagel to a coeliac is the failure this guards against.
 *
 * The rule is deliberately conservative: a named suggestion is only used when constraints are
 * known *and* none of them conflict. Unknown constraints fall back to generic wording, because
 * "we were not told" is not evidence that a food is safe.
 */

export type DietaryConstraints = {
  dietaryProfile?: string[] | null
  foodAllergies?: string[] | null
  foodIntolerances?: string[] | null
  lifestyleExclusions?: string[] | null
} | null

type Suggestion = {
  /** Minimum carb target this suggestion applies to. */
  minCarbs: number
  /** Keys in the `nutrition` namespace. */
  named: string
  generic: string
  /** Constraint values that rule this suggestion out, from the settings vocabulary. */
  conflicts: string[]
  /** The foods it names, for constraints the athlete typed in their own words. */
  foods: string[]
}

const SUGGESTIONS: Suggestion[] = [
  {
    minCarbs: 80,
    named: 'fueling_suggestion_high',
    generic: 'fueling_suggestion_high_generic',
    // bagel: wheat, gluten, yeast, processed; jam/banana: refined sugar, fructose.
    conflicts: [
      'WHEAT',
      'GLUTEN_FREE',
      'YEAST',
      'KETO',
      'PALEO',
      'LOW_FODMAP',
      'FRUCTOSE',
      'NO_REFINED_SUGAR',
      'NO_PROCESSED_FOODS'
    ],
    foods: ['BAGEL', 'JAM', 'BANANA']
  },
  {
    minCarbs: 40,
    named: 'fueling_suggestion_moderate',
    generic: 'fueling_suggestion_moderate_generic',
    // oats: gluten (cross-contamination), keto/paleo; honey: not vegan, fructose, FODMAP.
    conflicts: ['WHEAT', 'GLUTEN_FREE', 'VEGAN', 'KETO', 'PALEO', 'LOW_FODMAP', 'FRUCTOSE'],
    foods: ['OATMEAL', 'HONEY']
  },
  {
    minCarbs: 0,
    named: 'fueling_suggestion_light',
    generic: 'fueling_suggestion_light_generic',
    // fruit: fructose, many are high in FODMAPs; gel: refined sugar, processed, sweeteners, keto.
    conflicts: [
      'FRUCTOSE',
      'LOW_FODMAP',
      'KETO',
      'NO_REFINED_SUGAR',
      'NO_PROCESSED_FOODS',
      'NO_SWEETENERS',
      'SWEETENERS'
    ],
    foods: ['FRUIT', 'ENERGY_GEL']
  }
]

function normalize(values: string[] | null | undefined): string[] {
  if (!Array.isArray(values)) return []
  return values
    .filter((value): value is string => typeof value === 'string')
    .map((value) =>
      value
        .trim()
        .toUpperCase()
        .replace(/[\s-]+/g, '_')
    )
    .filter(Boolean)
}

/** Every constraint the athlete has set, flattened and normalized. */
export function flattenConstraints(constraints: DietaryConstraints): string[] {
  if (!constraints) return []
  return [
    ...normalize(constraints.dietaryProfile),
    ...normalize(constraints.foodAllergies),
    ...normalize(constraints.foodIntolerances),
    ...normalize(constraints.lifestyleExclusions)
  ]
}

/**
 * Key of the suggestion in the `nutrition` namespace.
 *
 * `constraints === null | undefined` means "not known" and yields the generic line.
 * An empty-but-present set means "no restrictions" and allows the named suggestion.
 */
export function fuelingSuggestionKey(targetCarbs: number, constraints: DietaryConstraints): string {
  const carbs = Number.isFinite(targetCarbs) ? targetCarbs : 0
  const suggestion =
    SUGGESTIONS.find((candidate) => carbs > candidate.minCarbs) ??
    (SUGGESTIONS[SUGGESTIONS.length - 1] as Suggestion)

  if (constraints === null || constraints === undefined) return suggestion.generic

  const active = flattenConstraints(constraints)
  const conflicted = active.some(
    (value) =>
      suggestion.conflicts.includes(value) ||
      (value.length >= 3 &&
        suggestion.foods.some((food) => food.includes(value) || value.includes(food)))
  )

  return conflicted ? suggestion.generic : suggestion.named
}

/** Exclusions that rule out gels, as in the screening of recommendations. */
const GEL_CONFLICTS = ['NO_REFINED_SUGAR', 'NO_PROCESSED_FOODS']

/** Whether gels can be named. Unknown constraints are not evidence that they can. */
export function allowsGels(constraints: DietaryConstraints): boolean {
  if (constraints === null || constraints === undefined) return false
  return !flattenConstraints(constraints).some(
    (value) => GEL_CONFLICTS.includes(value) || value === 'GEL' || value === 'GELS'
  )
}
