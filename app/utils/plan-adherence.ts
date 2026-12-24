/** Key in the `workout` texts that puts a plan adherence score (0 to 100) into words. */
export function planMatchKey(score: number): string {
  if (score >= 90) return 'adherence_score_high'
  if (score >= 75) return 'adherence_score_functional'
  if (score >= 60) return 'adherence_score_partial'
  return 'adherence_score_critical'
}
