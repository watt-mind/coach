import { plannedStepReps } from '../../shared/planned-step-traversal'

type SwimStepLike = {
  name?: string
  text?: string
  description?: string
  distance?: number
  duration?: number
  durationSeconds?: number
  reps?: number
  steps?: SwimStepLike[]
}

/** The "100m" of a pace such as "1:40/100m" is not a distance. */
const SWIM_DISTANCE_TOKEN_RE =
  /(?<!:\d{2}-?\s*(?:min\s*)?\/\s*|\S\/|\bper\s*)(?<![\d.])\b([1-9],\d{3}(?=\s*(?:m(?!i)|y))|\d+(?:\.\d+|,\d{1,2})?)\s*(km|mtrs?|m|y(?:r?ds?|ards?)?)\b/gi

const METERS_PER_YARD = 0.9144

/** Whole centimetres, as in a FIT file. A yard pool has no whole metres. */
const toCentimeters = (meters: number) => Math.round(meters * 100) / 100

function toDistanceMeters(rawValue: string, rawUnit: string) {
  // "1,500" metres are a thousand and more, any other comma is a decimal one.
  const value = Number.parseFloat(rawValue.replace(',', /,\d{3}$/.test(rawValue) ? '' : '.'))
  if (!Number.isFinite(value) || value <= 0) return null
  const normalizedUnit = rawUnit.toLowerCase()
  if (normalizedUnit.startsWith('y')) return toCentimeters(value * METERS_PER_YARD)
  if (normalizedUnit === 'km') return Math.round(value * 1000)
  if (normalizedUnit === 'mtr' || normalizedUnit === 'mtrs') return toCentimeters(value)
  if (normalizedUnit === 'm') {
    // In swim text, bare "m" is ambiguous. Treat it as distance only for realistic pool lengths.
    if (value >= 25 || value === 12.5) return toCentimeters(value)
    return null
  }
  return null
}

function cleanLabel(text: string) {
  return text.replace(/\s{2,}/g, ' ').trim()
}

export function extractSwimDistanceFromText(text?: string | null) {
  if (!text) return null
  for (const match of text.matchAll(SWIM_DISTANCE_TOKEN_RE)) {
    const distance = toDistanceMeters(match[1]!, match[2]!)
    // A duration such as 10m can come before the first pool length.
    if (!distance) continue
    const end = match.index + match[0].length
    return {
      distance,
      strippedText: cleanLabel(text.slice(0, match.index) + ' ' + text.slice(end))
    }
  }
  return null
}

export function normalizeSwimStep(step: SwimStepLike): SwimStepLike {
  if (!step || typeof step !== 'object') return step

  if (Array.isArray(step.steps) && step.steps.length > 0) {
    step.steps.forEach((child) => normalizeSwimStep(child))

    const reps = plannedStepReps(step)
    const nestedDistance = step.steps.reduce((sum, child) => {
      // The distance of a group already counts its repeats.
      const childReps = child?.steps?.length ? 1 : plannedStepReps(child || {})
      const childDistance = (Number(child?.distance) || 0) * childReps
      return sum + childDistance
    }, 0)
    if ((!Number(step.distance) || Number(step.distance) <= 0) && nestedDistance > 0) {
      step.distance = nestedDistance * reps
    }
    return step
  }

  const labelFields: Array<'name' | 'text' | 'description'> = ['name', 'text', 'description']
  let extractedDistance: number | null = null

  for (const field of labelFields) {
    const value = step[field]
    if (typeof value !== 'string' || value.trim().length === 0) continue
    const extracted = extractSwimDistanceFromText(value)
    if (!extracted) continue

    if (!extractedDistance) extractedDistance = extracted.distance
    if ((!Number(step.distance) || Number(step.distance) <= 0) && extractedDistance > 0) {
      step.distance = extractedDistance
    }
    step[field] = extracted.strippedText || undefined
  }

  if (step.distance !== undefined) {
    const numericDistance = Number(step.distance)
    step.distance = Number.isFinite(numericDistance) && numericDistance > 0 ? numericDistance : 0
  }

  return step
}

export function normalizeSwimStructure<T extends { steps?: SwimStepLike[] } | null | undefined>(
  structuredWorkout: T
) {
  if (!structuredWorkout || !Array.isArray(structuredWorkout.steps)) return structuredWorkout
  structuredWorkout.steps.forEach((step) => normalizeSwimStep(step))
  return structuredWorkout
}

export function getSwimStructureStats(
  structuredWorkout: { steps?: SwimStepLike[] } | null | undefined
) {
  let leafDistanceSteps = 0
  let totalLeafDistance = 0
  let maxLeafDurationWithoutDistance = 0

  const visit = (steps?: SwimStepLike[]) => {
    for (const step of steps || []) {
      if (Array.isArray(step.steps) && step.steps.length > 0) {
        visit(step.steps)
        continue
      }

      const distance = Number(step.distance) || 0
      const duration = Number(step.durationSeconds || step.duration) || 0

      if (distance > 0) {
        leafDistanceSteps += 1
        totalLeafDistance += distance
      } else if (duration > maxLeafDurationWithoutDistance) {
        maxLeafDurationWithoutDistance = duration
      }
    }
  }

  visit(structuredWorkout?.steps)

  return {
    leafDistanceSteps,
    totalLeafDistance,
    maxLeafDurationWithoutDistance
  }
}

export function shouldReparseSwimDescription(
  structuredWorkout: { steps?: SwimStepLike[] } | null | undefined,
  description?: string | null
) {
  if (!description || description.search(SWIM_DISTANCE_TOKEN_RE) === -1) return false

  const stats = getSwimStructureStats(structuredWorkout)
  return stats.leafDistanceSteps === 0 || stats.maxLeafDurationWithoutDistance >= 60 * 60
}
