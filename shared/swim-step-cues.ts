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
  // "Back" is in "Backstroke", but "IM" is not in "Improve".
  const isNamed = (word: string) =>
    new RegExp(
      `(?<!\\p{L})${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:style|stroke|s|ing)?(?!\\p{L})`,
      'iu'
    ).test(shownText)
  return [...new Set(words)].filter((word) => !isNamed(word)).join(', ')
}
