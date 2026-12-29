export interface MainSet<T> {
  count: number
  work: T
  /** False when the efforts ask for different targets, so no single one can be named. */
  isSameWork: boolean
  rest: T | null
}

/**
 * The set a workout is about: its hardest step when that one is repeated, and what lies between.
 * Steady workouts and mixed ones have no such set, and return null.
 */
export function findMainSet<T>(
  steps: T[],
  read: (step: T) => { seconds: number; intensity: number; target?: string | null }
): MainSet<T> | null {
  const values = steps.map(read)
  const hardest = Math.max(0, ...values.map(({ intensity }) => intensity))
  if (hardest <= 0) return null

  const isHardest = ({ intensity }: { intensity: number }) => intensity >= hardest * 0.98
  const positions = values.flatMap((value, index) => (isHardest(value) ? [index] : []))
  const first = positions[0]!
  const seconds = values[first]!.seconds
  if (positions.length < 2 || positions.some((index) => values[index]!.seconds !== seconds)) {
    return null
  }

  const between = positions.slice(1).map((position, index) => {
    const from = positions[index]! + 1
    return position - from === 1 ? from : null
  })
  const rest = between[0]
  const isSameRest = between.every(
    (index) =>
      index != null &&
      values[index]!.seconds === values[rest!]?.seconds &&
      values[index]!.target === values[rest!]?.target
  )
  return {
    count: positions.length,
    work: steps[first]!,
    isSameWork: positions.every((index) => values[index]!.target === values[first]!.target),
    rest: rest != null && isSameRest ? steps[rest]! : null
  }
}
