export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snacks'

export const DEFAULT_MEAL_TIMES: Record<MealType, string> = {
  breakfast: '07:00',
  lunch: '12:00',
  dinner: '18:00',
  snacks: '15:00'
}

export const MEAL_ALIASES: Record<MealType, string[]> = {
  breakfast: ['breakfast', 'morning'],
  lunch: ['lunch', 'noon', 'midday'],
  dinner: ['dinner', 'supper', 'evening'],
  snacks: ['snack', 'snacks']
}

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
  snacks: [
    'tentempié',
    'tentempiés',
    'collation',
    'collations',
    'kisétkezés',
    'kisétkezések',
    'spuntino',
    'spuntini',
    '間食',
    'tussendoortje',
    'перекус',
    'перекусы',
    '加餐'
  ]
}

/** The meal a pattern slot stands for, or null for a name that does not say. */
export function mealTypeForSlotName(name: unknown): MealType | null {
  const written = String(name || '')
    .trim()
    .toLowerCase()
    .normalize('NFC')
  const types = ['snacks', 'breakfast', 'lunch', 'dinner'] as const
  const translated = types.find((type) => TRANSLATED_MEALS[type].includes(written))
  if (translated) return translated

  const words = written.split(/[^a-z]+/)
  // Snacks first: "Evening snack" is a snack.
  return types.find((type) => MEAL_ALIASES[type].some((alias) => words.includes(alias))) ?? null
}
