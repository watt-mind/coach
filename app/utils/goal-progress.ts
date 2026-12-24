/**
 * Percentage of the way from start to target. Moving away from the target counts as 0%.
 */
export function calculateGoalProgress(
  start: number | null | undefined,
  current: number | null | undefined,
  target: number | null | undefined
): number {
  if (start == null || current == null || target == null) return 0
  if (target === start) return 100

  const percent = Math.round(((current - start) / (target - start)) * 100)
  return Math.min(100, Math.max(0, percent))
}
