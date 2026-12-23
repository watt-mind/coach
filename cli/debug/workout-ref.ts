const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i

/** Reads a workout ID and its environment from a Coach Watts link, or from a bare ID. */
export function parseWorkoutRef(input: string): { workoutId: string; isProd: boolean } {
  let host = ''
  try {
    host = new URL(input.includes('://') ? input : `https://${input}`).hostname
  } catch {
    // Not a link, so it says nothing about the environment.
  }
  return {
    workoutId: input.match(UUID)?.[0] ?? input,
    isProd: host === 'coachwatts.com' || host.endsWith('.coachwatts.com')
  }
}
