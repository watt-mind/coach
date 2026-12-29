import { sampleCadenceSeconds } from '../../shared/sample-clock'

/** Require repeated spacing so that a single GPS outage never sets the recording rate. */
export function gpsSampleSpacing(indices: number[]) {
  const step = sampleCadenceSeconds(indices)
  if (step <= 1) return 1
  let matches = 0
  for (let i = 1; i < indices.length; i++) {
    if (indices[i]! - indices[i - 1]! === step) matches++
    if (matches === 2) return step
  }
  return 1
}
