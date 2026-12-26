import type { WorkoutContractIssue } from '../../shared/structured-workout-contract'

/** The number and name of the step at a path such as `steps[2].steps[0].pace`: `3.1 "Tempo"`. */
function stepLabel(structure: any, path: string): string {
  const indexes = [...path.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]))
  const step = indexes.reduce((node, index) => node?.steps?.[index], structure)
  const name = String(step?.name || '').trim()
  return `${indexes.map((index) => index + 1).join('.')}${name ? ` "${name}"` : ''}`
}

/** Tells which step has the first of the paces that could not be calculated. */
export function unresolvedPaceMessage(
  structure: unknown,
  diagnostics?: Array<{ path: string }>
): string {
  const path = diagnostics?.[0]?.path
  if (!path?.includes('[')) {
    return 'Structure has unresolved targets. Declare target units before saving.'
  }
  const step = stepLabel(structure, path)
  return `Step ${step} has a pace that cannot be calculated. Set the pace again, or add your threshold pace in the sport settings.`
}

/** Lets issues of `validateCanonicalSemantics` say which step they are about. */
export function nameStepsOutOfRange(
  structure: unknown,
  issues: WorkoutContractIssue[]
): WorkoutContractIssue[] {
  return issues.map((issue) => {
    if (!issue.path.includes('[')) return issue
    const step = stepLabel(structure, issue.path)
    return {
      ...issue,
      message: `Step ${step} has a length or a pace outside the possible range. Correct it, then save.`
    }
  })
}
