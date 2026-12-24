export interface WorkoutLoad {
  tss?: number | null
  trainingLoad?: number | null
  hrLoad?: number | null
  trimp?: number | null
}

/**
 * The load a completed workout counts with, in the order in which normalizeTSS fills a missing TSS:
 * TSS, the provider's training load, heart rate load, TRIMP. A TSS of 0 counts as entered; a 0 in
 * the other fields means that there was no usable data.
 */
export function getStressScore(workout: WorkoutLoad): number {
  const { tss, trainingLoad, hrLoad, trimp } = workout
  return tss ?? [trainingLoad, hrLoad, trimp].find((load) => load && load > 0) ?? 0
}
