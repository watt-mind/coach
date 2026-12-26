/**
 * Stroke and equipment of a swim step, such as "Back, Fins", without those that a text next to them
 * names already.
 */
export function swimStepCues(step: any, shownText = ''): string {
  const equipment = Array.isArray(step?.equipment) ? step.equipment : []
  const words = [step?.stroke, ...equipment]
    .filter((word): word is string => typeof word === 'string')
    .map((word) => word.trim())
    .filter(Boolean)
  const isNamed = (word: string) =>
    new RegExp(`(?<![\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu').test(shownText)
  return [...new Set(words)].filter((word) => !isNamed(word)).join(', ')
}
