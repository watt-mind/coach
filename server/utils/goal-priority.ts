const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 }

/**
 * Sort goals HIGH, MEDIUM, LOW. Goal.priority is a string column, so ordering by it
 * in the database is alphabetical. The sort is stable: ties keep the query's order.
 */
export function sortGoalsByPriority<T extends { priority?: string | null }>(goals: T[]): T[] {
  const rank = (goal: T) =>
    PRIORITY_RANK[String(goal.priority || '').toUpperCase()] ?? PRIORITY_RANK.MEDIUM!
  return [...goals].sort((a, b) => rank(a) - rank(b))
}
