import { normalizeYouTubeUrl } from '../../server/utils/strength-exercise-library'

function stripFromEntry(entry: any): any {
  if (!entry || typeof entry !== 'object') return entry

  const result = { ...entry }
  if (result.videoUrl && !normalizeYouTubeUrl(result.videoUrl)) delete result.videoUrl
  if (Array.isArray(result.steps)) result.steps = result.steps.map(stripFromEntry)
  return result
}

/**
 * Drops video URLs the model invented, so normalization does not reject the whole workout.
 * For AI output only: user-submitted payloads must keep failing validation.
 */
export function stripUnsupportedVideoUrls(structure: any): any {
  if (!structure || typeof structure !== 'object') return structure

  const result = { ...structure }
  // `steps` is the legacy shape, which normalization also reads video URLs from.
  for (const key of ['exercises', 'blocks', 'steps']) {
    if (Array.isArray(result[key])) result[key] = result[key].map(stripFromEntry)
  }
  return result
}
