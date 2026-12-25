/** The generator writes explanations for these day counts only, over all sports and tags. */
export const EXPLANATION_PERIODS = [7, 14, 30, 90]

export function hasExplanationPeriod(period: number | string): boolean {
  return EXPLANATION_PERIODS.includes(Number(period))
}
