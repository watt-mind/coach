/**
 * The focus of an athlete's training week. A change of focus writes `focusKey` and `focusLabel`
 * but not `focus`, so they come first. Library templates are edited through `focus` instead.
 */
export function weekFocus(
  week:
    | { focus?: string | null; focusKey?: string | null; focusLabel?: string | null }
    | null
    | undefined
): string | null {
  return week?.focusLabel || week?.focusKey || week?.focus || null
}
