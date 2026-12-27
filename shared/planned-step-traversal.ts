type PlannedStepNode = Record<string, any>

export interface PlannedStepRow {
  kind: 'step'
  step: PlannedStepNode
  /** Number of enclosing repeats. Containers that run once do not count. */
  depth: number
  /** Position in the plan, such as `1-0-2`: node index, repetition, child index. */
  path: string
}

export interface PlannedRepeatRow {
  kind: 'repeat'
  reps: number
  depth: number
}

/** Repeat count of a container or a single step: whole and at least 1, whatever was stored. */
export function plannedStepReps(node: PlannedStepNode): number {
  const reps = Math.trunc(Number(node.reps || node.repeat || node.intervals || 1))
  return Number.isFinite(reps) ? Math.max(1, reps) : 1
}

/** The single steps below a node, however deeply repeated, each with how often it is performed. */
export function listRepeatedLeafSteps(
  node: PlannedStepNode
): Array<{ step: PlannedStepNode; reps: number }> {
  const reps = plannedStepReps(node)
  if (!Array.isArray(node.steps) || node.steps.length === 0) return [{ step: node, reps }]
  return node.steps.flatMap((child: PlannedStepNode) =>
    listRepeatedLeafSteps(child).map((leaf) => ({ step: leaf.step, reps: leaf.reps * reps }))
  )
}

/** Duration of a step in seconds, or 0 for untimed steps (lap button, distance only). */
export function plannedStepDurationSeconds(step: PlannedStepNode): number {
  return (
    Number(
      step.durationSec ||
        step.durationSeconds ||
        step.duration ||
        step.duration_s ||
        step.elapsed_time ||
        0
    ) || 0
  )
}

/**
 * Lists the steps of a structured workout in the order they are performed. Nodes with child steps
 * are containers: their children are repeated. A single step can have repeats too. Each repeat of
 * more than one is announced by a `repeat` row. Untimed steps are included, so that callers can decide what to do with them.
 */
export function traversePlannedSteps(
  nodes: unknown,
  depth = 0,
  parentPath = ''
): Array<PlannedStepRow | PlannedRepeatRow> {
  const rows: Array<PlannedStepRow | PlannedRepeatRow> = []
  if (!Array.isArray(nodes)) return rows

  for (const [index, node] of nodes.entries()) {
    if (!node || typeof node !== 'object') continue
    const path = `${parentPath}${index}`

    const reps = plannedStepReps(node)
    if (reps > 1) rows.push({ kind: 'repeat', reps, depth })

    if (!Array.isArray(node.steps) || node.steps.length === 0) {
      if (reps === 1) rows.push({ kind: 'step', step: node, depth, path })
      else {
        for (let rep = 0; rep < reps; rep++) {
          rows.push({ kind: 'step', step: node, depth: depth + 1, path: `${path}-${rep}` })
        }
      }
      continue
    }

    for (let rep = 0; rep < reps; rep++) {
      rows.push(
        ...traversePlannedSteps(node.steps, reps > 1 ? depth + 1 : depth, `${path}-${rep}-`)
      )
    }
  }
  return rows
}

/** Only the steps that are performed, without the rows that announce a repeat. */
export function listExecutablePlannedSteps(nodes: unknown): PlannedStepRow[] {
  return traversePlannedSteps(nodes).filter((row) => row.kind === 'step')
}
