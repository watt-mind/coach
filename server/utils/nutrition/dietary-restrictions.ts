import { prisma } from '../db'

type DietarySettings = {
  foodAllergies?: string[] | null
  foodIntolerances?: string[] | null
  dietaryProfile?: string[] | null
  lifestyleExclusions?: string[] | null
}

/** What the athlete can't or doesn't eat, as a section of a prompt. Empty without any. */
export function formatDietaryRestrictions(settings: DietarySettings | null | undefined) {
  const lines = (
    [
      ['Food allergies', settings?.foodAllergies],
      ['Food intolerances', settings?.foodIntolerances],
      ['Diet', settings?.dietaryProfile],
      ['Does not eat', settings?.lifestyleExclusions]
    ] as const
  ).flatMap(([label, values]) =>
    values?.length ? [`- ${label}: ${[values].flat().join(', ')}`] : []
  )
  return lines.length
    ? `\n### Dietary Restrictions (never suggest food against these)\n${lines.join('\n')}\n`
    : ''
}

export async function loadDietaryRestrictions(userId: string) {
  return formatDietaryRestrictions(
    await prisma.userNutritionSettings.findUnique({
      where: { userId },
      select: {
        foodAllergies: true,
        foodIntolerances: true,
        dietaryProfile: true,
        lifestyleExclusions: true
      }
    })
  )
}
