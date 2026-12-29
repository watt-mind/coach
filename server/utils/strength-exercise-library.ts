import { strengthDurationSeconds } from '../../shared/strength-duration'
import { listRepeatedLeafSteps } from '../../shared/planned-step-traversal'

const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'])

const STRENGTH_BLOCK_TYPES = new Set([
  'warmup',
  'single_exercise',
  'cooldown',
  'superset',
  'circuit'
])

const STRENGTH_PRESCRIPTION_MODES = new Set([
  'reps',
  'reps_per_side',
  'duration',
  'distance_meters',
  'distance_km',
  'distance_ft',
  'distance_yd',
  'distance_miles'
])

const STRENGTH_LOAD_MODES = new Set([
  'none',
  'generic',
  'weight_lb',
  'weight_kg',
  'weight_per_side_lb',
  'weight_per_side_kg'
])

function parseUrl(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    return new URL(value.trim())
  } catch {
    return null
  }
}

function createId(prefix: string, index = 0) {
  return `${prefix}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`
}

function inferBlockType(title: unknown) {
  const normalized = String(title || '')
    .trim()
    .toLowerCase()

  if (normalized.includes('warm')) return 'warmup'
  if (normalized.includes('cool')) return 'cooldown'
  if (normalized.includes('super')) return 'superset'
  if (normalized.includes('circuit')) return 'circuit'
  return 'single_exercise'
}

function sanitizeTitle(type: string, value: unknown) {
  const title = String(value || '').trim()
  if (title) return title
  if (type === 'warmup') return 'Warm Up'
  if (type === 'cooldown') return 'Cooldown'
  if (type === 'superset') return 'Superset'
  if (type === 'circuit') return 'Circuit'
  return 'Single Exercise'
}

function normalizeOptionalString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function normalizeStringArray(value: unknown) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.map((entry) => String(entry || '').trim()).filter(Boolean))]
}

function normalizeAliasArray(value: unknown, title?: string) {
  const normalizedTitle = String(title || '')
    .trim()
    .toLowerCase()
  return normalizeStringArray(value).filter((alias) => alias.toLowerCase() !== normalizedTitle)
}

function normalizePositiveInt(value: unknown) {
  const numeric = Number(value)
  return Number.isFinite(numeric) && numeric > 0 ? Math.trunc(numeric) : undefined
}

function normalizeNumber(value: unknown) {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : undefined
}

function normalizePrescriptionMode(value: unknown) {
  const normalized = String(value || '').trim()
  return STRENGTH_PRESCRIPTION_MODES.has(normalized) ? normalized : 'reps'
}

function normalizeLoadMode(value: unknown) {
  const normalized = String(value || '').trim()
  return STRENGTH_LOAD_MODES.has(normalized) ? normalized : 'none'
}

function inferLoadMode(weight: unknown) {
  const normalized = String(weight || '')
    .trim()
    .toLowerCase()

  if (!normalized) return 'none'
  if (normalized.includes('/side') && normalized.includes('lb')) return 'weight_per_side_lb'
  if (normalized.includes('/side') && normalized.includes('kg')) return 'weight_per_side_kg'
  if (normalized.includes('lb')) return 'weight_lb'
  if (normalized.includes('kg')) return 'weight_kg'
  return 'generic'
}

function normalizeValue(value: unknown) {
  if (value === null || value === undefined) return undefined
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined
  if (typeof value === 'string' && value.trim()) return value.trim()
  return undefined
}

function summarizeSetRows(
  setRows: Array<{ value?: string; loadValue?: string; restOverride?: string }>,
  field: 'value' | 'loadValue'
) {
  const values = setRows.map((row) => String(row?.[field] || '').trim()).filter(Boolean)

  if (!values.length) return undefined
  const uniqueValues = [...new Set(values)]
  return uniqueValues.length === 1 ? uniqueValues[0] : uniqueValues.join(', ')
}

export function extractYouTubeVideoId(value: unknown): string | null {
  const url = parseUrl(value)
  if (!url || !YOUTUBE_HOSTS.has(url.hostname)) return null

  if (url.hostname === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0]
    return id || null
  }

  if (url.pathname === '/watch') {
    return url.searchParams.get('v')
  }

  const parts = url.pathname.split('/').filter(Boolean)
  const embedIndex = parts.findIndex((part) => part === 'embed' || part === 'shorts')
  if (embedIndex >= 0) return parts[embedIndex + 1] || null

  return null
}

export function normalizeYouTubeUrl(value: unknown): string | null {
  const videoId = extractYouTubeVideoId(value)
  return videoId ? `https://www.youtube.com/watch?v=${videoId}` : null
}

/** Most sets one exercise can hold, far above any real prescription. */
export const MAX_STRENGTH_SETS = 100

export function normalizeStrengthSetRows(
  setRows: unknown,
  desiredCount?: number,
  template?: { value?: string; loadValue?: string; restOverride?: string }
) {
  const rows = Array.isArray(setRows) ? setRows.slice(0, MAX_STRENGTH_SETS) : []
  const normalized = rows.map((row: any, index: number) => ({
    id: typeof row?.id === 'string' && row.id.trim() ? row.id.trim() : createId('set', index),
    index: index + 1,
    value: normalizeValue(row?.value) || '',
    loadValue: normalizeValue(row?.loadValue) || '',
    restOverride: normalizeOptionalString(row?.restOverride) || ''
  }))

  const targetCount = Math.min(
    Math.max(desiredCount || normalized.length || 1, 1),
    MAX_STRENGTH_SETS
  )
  while (normalized.length < targetCount) {
    normalized.push({
      id: createId('set', normalized.length),
      index: normalized.length + 1,
      value: String(template?.value || '').trim(),
      loadValue: String(template?.loadValue || '').trim(),
      restOverride: String(template?.restOverride || '').trim()
    })
  }

  return normalized.slice(0, targetCount).map((row, index) => ({
    ...row,
    index: index + 1
  }))
}

function inferLegacyPrescriptionMode(input: any) {
  const duration = Number(input?.duration)
  if (Number.isFinite(duration) && duration > 0) return 'duration'

  const explicit = String(input?.prescriptionType || '').trim()
  if (STRENGTH_PRESCRIPTION_MODES.has(explicit)) return explicit

  const reps = String(input?.reps || '')
    .trim()
    .toLowerCase()
  if (reps.includes('/side')) return 'reps_per_side'

  const valueUnit = String(input?.valueUnit || '')
    .trim()
    .toLowerCase()
  if (valueUnit === 'meters' || valueUnit === 'm') return 'distance_meters'
  if (valueUnit === 'km') return 'distance_km'
  if (valueUnit === 'ft') return 'distance_ft'
  if (valueUnit === 'yd') return 'distance_yd'
  if (valueUnit === 'miles' || valueUnit === 'mi') return 'distance_miles'
  return 'reps'
}

function inferLegacyValue(input: any, prescriptionMode: string) {
  if (prescriptionMode === 'duration') {
    const duration = normalizePositiveInt(input?.duration)
    return duration ? String(duration) : ''
  }

  if (prescriptionMode.startsWith('distance_')) {
    return normalizeValue(input?.value) || ''
  }

  const reps = String(input?.reps || '').trim()
  if (!reps) return ''
  return prescriptionMode === 'reps_per_side' ? reps.replace(/\/side/i, '').trim() || reps : reps
}

function normalizeLegacyStructuredStepToStrengthStep(
  input: any,
  blockIndex: number,
  stepIndex: number
) {
  const durationSeconds = normalizePositiveInt(input?.durationSeconds || input?.duration)
  const baseName = String(input?.name || input?.type || '').trim() || `Exercise ${stepIndex + 1}`
  const notes: string[] = []

  if (normalizeOptionalString(input?.description)) {
    notes.push(String(input.description).trim())
  }
  if (typeof input?.rpe === 'number' && Number.isFinite(input.rpe)) {
    notes.push(`Target RPE ${Number(input.rpe)}/10`)
  }

  return {
    id:
      typeof input?.id === 'string' && input.id.trim()
        ? input.id.trim()
        : createId(`step-${blockIndex}`, stepIndex),
    name: baseName,
    notes: notes.join('. ') || undefined,
    intent: normalizeOptionalString(input?.intent),
    prescriptionMode: 'duration',
    loadMode: 'none',
    defaultRest: undefined,
    showRestColumn: false,
    setRows: normalizeStrengthSetRows(
      [
        {
          value: durationSeconds ? String(durationSeconds) : ''
        }
      ],
      1,
      {
        value: durationSeconds ? String(durationSeconds) : ''
      }
    )
  }
}

function normalizeLegacyStructuredStepsToBlocks(legacySteps: unknown) {
  if (!Array.isArray(legacySteps) || legacySteps.length === 0) return []

  return legacySteps.map((step: any, blockIndex: number) => {
    const type = inferBlockType(step?.name || step?.type)
    const title = sanitizeTitle(type, step?.name || step?.type)
    const normalizedBlock: Record<string, any> = {
      id:
        typeof step?.id === 'string' && step.id.trim()
          ? `block-${step.id.trim()}`
          : createId('block', blockIndex),
      type,
      title,
      steps: []
    }

    // A repeated parent repeats the sets of each exercise below it.
    normalizedBlock.steps = listRepeatedLeafSteps(step).map(({ step: child, reps }, stepIndex) => {
      const exercise = normalizeLegacyStructuredStepToStrengthStep(child, blockIndex, stepIndex)
      exercise.setRows = normalizeStrengthSetRows([], reps, {
        value: exercise.setRows[0]!.value
      })
      return exercise
    })
    return normalizedBlock
  })
}

function buildLibrarySummaryFields(normalized: Record<string, any>) {
  const setRows = Array.isArray(normalized.setRows) ? normalized.setRows : []
  const valueSummary = summarizeSetRows(setRows, 'value')
  const loadSummary = summarizeSetRows(setRows, 'loadValue')
  const firstRestOverride = setRows.find((row: any) => row?.restOverride)?.restOverride

  normalized.sets = setRows.length || undefined
  normalized.weight = loadSummary
  normalized.rest = normalized.defaultRest || firstRestOverride || undefined

  if (normalized.prescriptionMode === 'duration') {
    const duration = normalizePositiveInt(inSeconds(valueSummary || ''))
    normalized.duration = duration
    delete normalized.reps
  } else if (valueSummary) {
    normalized.reps =
      normalized.prescriptionMode === 'reps_per_side' ? `${valueSummary}/side` : valueSummary
    delete normalized.duration
  } else {
    delete normalized.reps
    delete normalized.duration
  }
}

export function normalizeStrengthExerciseLibraryItem(input: any) {
  const normalized: Record<string, any> = {
    title: String(input?.title || '').trim()
  }

  if (!normalized.title) {
    throw new Error('Exercise title is required')
  }

  normalized.aliases = normalizeAliasArray(input?.aliases, normalized.title)
  if (normalizeOptionalString(input?.intent)) normalized.intent = input.intent.trim()
  if (normalizeOptionalString(input?.movementPattern)) {
    normalized.movementPattern = input.movementPattern.trim()
  }
  normalized.targetMuscleGroups = normalizeStringArray(input?.targetMuscleGroups)
  if (normalizeOptionalString(input?.notes)) normalized.notes = input.notes.trim()
  if (normalizeOptionalString(input?.videoUrl)) {
    const normalizedVideoUrl = normalizeYouTubeUrl(input.videoUrl)
    if (!normalizedVideoUrl) {
      throw new Error('Only valid YouTube URLs are supported for exercise videos')
    }
    normalized.videoUrl = normalizedVideoUrl
  }

  const legacySets = Array.isArray(input?.setRows)
    ? undefined
    : normalizePositiveInt(input?.sets) || 1
  const legacyWeight = normalizeOptionalString(input?.weight) || ''
  const legacyRest = normalizeOptionalString(input?.rest) || ''
  const legacyPrescriptionMode = inferLegacyPrescriptionMode(input)
  const legacyValue = inferLegacyValue(input, legacyPrescriptionMode)

  normalized.prescriptionMode = normalizePrescriptionMode(
    input?.prescriptionMode || legacyPrescriptionMode
  )
  normalized.loadMode = normalizeLoadMode(input?.loadMode || inferLoadMode(input?.weight))
  normalized.defaultRest = normalizeOptionalString(input?.defaultRest || input?.rest)
  normalized.setRows = normalizeStrengthSetRows(input?.setRows, legacySets, {
    value: legacyValue,
    loadValue: legacyWeight,
    restOverride: ''
  })

  if (Number.isFinite(Number(input?.rpe)) && Number(input.rpe) > 0) {
    normalized.rpe = Number(input.rpe)
  }

  buildLibrarySummaryFields(normalized)
  return normalized
}

const PRESCRIPTION_FIELDS = [
  'sets',
  'reps',
  'weight',
  'duration',
  'rest',
  'prescriptionMode',
  'loadMode',
  'defaultRest',
  'setRows'
] as const

/** Set rows for a partial update: the stored rows with the sent shorthand fields applied. */
function patchStoredSetRows(input: any, stored: any[]) {
  const value = normalizeValue(input.duration) ?? normalizeValue(input.reps)?.replace(/\/side/i, '')
  const loadValue = normalizeValue(input.weight)
  const rows = stored.map((row) => ({
    ...row,
    ...(value !== undefined ? { value } : {}),
    ...(loadValue !== undefined ? { loadValue } : {})
  }))

  return normalizeStrengthSetRows(rows, normalizePositiveInt(input.sets), rows[rows.length - 1])
}

/**
 * Like `normalizeStrengthExerciseLibraryItem`, but for an update: whatever the request
 * leaves out is left out of the result, so the stored value stays.
 */
export function normalizeStrengthExercisePatch(input: any, existing: any) {
  const changesPrescription = PRESCRIPTION_FIELDS.some((field) => input[field] !== undefined)
  const merged = { ...input }

  if (changesPrescription) {
    // A shorthand field says more about the mode than the stored one does.
    if (input.duration === undefined && input.reps === undefined) {
      merged.prescriptionMode ??= existing.prescriptionMode
    }
    if (input.weight === undefined) merged.loadMode ??= existing.loadMode
    if (input.rest === undefined) merged.defaultRest ??= existing.defaultRest
    if (input.setRows === undefined && existing.setRows?.length) {
      merged.setRows = patchStoredSetRows(input, existing.setRows)
    }
  }

  const normalized = normalizeStrengthExerciseLibraryItem(merged)

  const unsent = new Set<string>(changesPrescription ? [] : PRESCRIPTION_FIELDS)
  if (input.aliases === undefined) unsent.add('aliases')
  if (input.targetMuscleGroups === undefined) unsent.add('targetMuscleGroups')

  return Object.fromEntries(Object.entries(normalized).filter(([field]) => !unsent.has(field)))
}

export function normalizeStructuredStrengthExercise(input: any) {
  const normalized = normalizeStrengthExerciseLibraryItem({
    ...input,
    title: input?.name
  })

  const structured: Record<string, any> = {
    name: normalized.title
  }

  if (typeof input?.group === 'string' && input.group.trim()) structured.group = input.group.trim()
  if (typeof input?.libraryExerciseId === 'string' && input.libraryExerciseId.trim()) {
    structured.libraryExerciseId = input.libraryExerciseId.trim()
  }
  if (normalized.intent) structured.intent = normalized.intent
  if (normalized.movementPattern) structured.movementPattern = normalized.movementPattern
  if (normalized.targetMuscleGroups?.length) {
    structured.targetMuscleGroups = normalized.targetMuscleGroups
  }
  if (normalized.notes) structured.notes = normalized.notes
  if (normalized.videoUrl) structured.videoUrl = normalized.videoUrl
  if (normalized.sets) structured.sets = normalized.sets
  if (normalized.reps) structured.reps = normalized.reps
  if (normalized.weight) structured.weight = normalized.weight
  if (normalized.duration) structured.duration = normalized.duration
  if (normalized.rest) structured.rest = normalized.rest
  if (normalized.rpe) structured.rpe = normalized.rpe
  if (normalized.prescriptionMode) structured.prescriptionMode = normalized.prescriptionMode
  if (normalized.loadMode) structured.loadMode = normalized.loadMode
  if (normalized.defaultRest) structured.defaultRest = normalized.defaultRest
  if (Array.isArray(normalized.setRows)) structured.setRows = normalized.setRows

  return structured
}

export function normalizeStructuredStrengthExercises(exercises: unknown) {
  if (!Array.isArray(exercises)) return []
  return exercises.map((exercise) => normalizeStructuredStrengthExercise(exercise))
}

function normalizeLegacyExerciseToStep(input: any, index: number) {
  // Sent set rows decide the count; `sets` only expands a summary-only exercise.
  const legacySets = input?.setRows?.length ? undefined : normalizePositiveInt(input?.sets) || 1
  const prescriptionMode = normalizePrescriptionMode(
    input?.prescriptionMode || inferLegacyPrescriptionMode(input)
  )
  const starterValue = inferLegacyValue(input, prescriptionMode)
  const starterLoad = normalizeOptionalString(input?.weight) || ''

  const step: Record<string, any> = {
    id: input?.id || input?._id || createId('step', index),
    name: String(input?.name || '').trim(),
    prescriptionMode,
    loadMode: normalizeLoadMode(input?.loadMode || inferLoadMode(input?.weight)),
    defaultRest: normalizeOptionalString(input?.defaultRest || input?.rest),
    setRows: normalizeStrengthSetRows(input?.setRows, legacySets, {
      value: starterValue,
      loadValue: starterLoad
    })
  }
  step.showRestColumn = step.setRows.some((row: any) => row.restOverride)

  if (!step.name) {
    throw new Error('Strength steps require an exercise name')
  }

  if (typeof input?.libraryExerciseId === 'string' && input.libraryExerciseId.trim()) {
    step.libraryExerciseId = input.libraryExerciseId.trim()
  }
  if (normalizeOptionalString(input?.videoUrl)) {
    const normalizedVideoUrl = normalizeYouTubeUrl(input.videoUrl)
    if (!normalizedVideoUrl) {
      throw new Error('Only valid YouTube URLs are supported for exercise videos')
    }
    step.videoUrl = normalizedVideoUrl
  }
  if (normalizeOptionalString(input?.notes)) step.notes = input.notes.trim()
  if (normalizeOptionalString(input?.movementPattern))
    step.movementPattern = input.movementPattern.trim()
  if (normalizeOptionalString(input?.intent)) step.intent = input.intent.trim()
  if (normalizeStringArray(input?.targetMuscleGroups).length) {
    step.targetMuscleGroups = normalizeStringArray(input?.targetMuscleGroups)
  }

  return step
}

function normalizeStep(step: any, blockIndex: number, stepIndex: number) {
  const legacySets = Array.isArray(step?.setRows)
    ? undefined
    : normalizePositiveInt(step?.sets) || 1
  const legacyMode = inferLegacyPrescriptionMode(step)
  const starterValue = inferLegacyValue(step, legacyMode)
  const starterLoad = normalizeOptionalString(step?.weight) || ''

  const normalizedStep: Record<string, any> = {
    id:
      typeof step?.id === 'string' && step.id.trim()
        ? step.id.trim()
        : createId(`step-${blockIndex}`, stepIndex),
    name: String(step?.name || '').trim()
  }

  if (!normalizedStep.name) {
    throw new Error('Strength steps require an exercise name')
  }

  if (typeof step?.libraryExerciseId === 'string' && step.libraryExerciseId.trim()) {
    normalizedStep.libraryExerciseId = step.libraryExerciseId.trim()
  }
  if (normalizeOptionalString(step?.videoUrl)) {
    const normalizedVideoUrl = normalizeYouTubeUrl(step.videoUrl)
    if (!normalizedVideoUrl) {
      throw new Error('Only valid YouTube URLs are supported for exercise videos')
    }
    normalizedStep.videoUrl = normalizedVideoUrl
  }
  if (normalizeOptionalString(step?.notes)) normalizedStep.notes = step.notes.trim()
  if (normalizeOptionalString(step?.movementPattern)) {
    normalizedStep.movementPattern = step.movementPattern.trim()
  }
  if (normalizeOptionalString(step?.intent)) normalizedStep.intent = step.intent.trim()
  if (normalizeStringArray(step?.targetMuscleGroups).length) {
    normalizedStep.targetMuscleGroups = normalizeStringArray(step?.targetMuscleGroups)
  }

  normalizedStep.prescriptionMode = normalizePrescriptionMode(step?.prescriptionMode || legacyMode)
  normalizedStep.loadMode = normalizeLoadMode(step?.loadMode || inferLoadMode(step?.weight))
  normalizedStep.defaultRest = normalizeOptionalString(step?.defaultRest || step?.rest)
  normalizedStep.setRows = normalizeStrengthSetRows(step?.setRows, legacySets, {
    value: starterValue,
    loadValue: starterLoad
  })
  normalizedStep.showRestColumn =
    typeof step?.showRestColumn === 'boolean'
      ? step.showRestColumn
      : normalizedStep.setRows.some((row: any) => row?.restOverride)

  return normalizedStep
}

export function normalizeStructuredStrengthBlocks(
  blocks: unknown,
  legacyExercises?: unknown,
  legacySteps?: unknown
) {
  if (Array.isArray(blocks) && blocks.length > 0) {
    return blocks.map((block: any, blockIndex: number) => {
      const type = STRENGTH_BLOCK_TYPES.has(String(block?.type || '').trim())
        ? String(block.type).trim()
        : inferBlockType(block?.title)

      const normalizedBlock: Record<string, any> = {
        id:
          typeof block?.id === 'string' && block.id.trim()
            ? block.id.trim()
            : createId('block', blockIndex),
        type,
        title: sanitizeTitle(type, block?.title),
        steps: []
      }

      if (normalizeOptionalString(block?.notes)) normalizedBlock.notes = block.notes.trim()
      if (Number.isFinite(Number(block?.durationSec)) && Number(block.durationSec) > 0) {
        normalizedBlock.durationSec = Math.trunc(Number(block.durationSec))
      }

      normalizedBlock.steps = Array.isArray(block?.steps)
        ? block.steps.map((step: any, stepIndex: number) =>
            normalizeStep(step, blockIndex, stepIndex)
          )
        : []

      return normalizedBlock
    })
  }

  if (Array.isArray(legacyExercises) && legacyExercises.length > 0) {
    const groupMap = new Map<string, any>()

    for (const [index, exercise] of legacyExercises.entries()) {
      const title = String(exercise?.group || exercise?.phase || '').trim() || 'Routine'
      if (!groupMap.has(title)) {
        const type = inferBlockType(title)
        groupMap.set(title, {
          id: createId('block', groupMap.size),
          type,
          title: sanitizeTitle(type, title),
          steps: []
        })
      }

      groupMap.get(title).steps.push(normalizeLegacyExerciseToStep(exercise, index))
    }

    return [...groupMap.values()]
  }

  if (Array.isArray(legacySteps) && legacySteps.length > 0) {
    return normalizeLegacyStructuredStepsToBlocks(legacySteps)
  }

  return []
}

export function flattenStrengthBlocksToExercises(blocks: unknown) {
  const normalizedBlocks = normalizeStructuredStrengthBlocks(blocks)
  const exercises: Record<string, any>[] = []

  for (const block of normalizedBlocks) {
    for (const step of block.steps || []) {
      const setRows = Array.isArray(step.setRows) ? step.setRows : []
      const valueSummary = summarizeSetRows(setRows, 'value')
      const loadSummary = summarizeSetRows(setRows, 'loadValue')
      const firstRestOverride = setRows.find((row: any) => row?.restOverride)?.restOverride

      const exercise: Record<string, any> = {
        id: step.id,
        group: block.title,
        name: step.name,
        sets: setRows.length || 1,
        prescriptionType: step.prescriptionMode
      }

      if (step.libraryExerciseId) exercise.libraryExerciseId = step.libraryExerciseId
      if (step.videoUrl) exercise.videoUrl = step.videoUrl
      if (step.notes) exercise.notes = step.notes
      if (step.movementPattern) exercise.movementPattern = step.movementPattern
      if (step.intent) exercise.intent = step.intent
      if (loadSummary) exercise.weight = loadSummary
      if (step.defaultRest || firstRestOverride)
        exercise.rest = step.defaultRest || firstRestOverride

      if (step.prescriptionMode === 'duration') {
        const duration = normalizePositiveInt(inSeconds(valueSummary || ''))
        if (duration) exercise.duration = duration
      } else if (valueSummary) {
        exercise.reps =
          step.prescriptionMode === 'reps_per_side' ? `${valueSummary}/side` : valueSummary
      }

      if (step.prescriptionMode.startsWith('distance_') && valueSummary) {
        exercise.value = valueSummary
        exercise.valueUnit = step.prescriptionMode.replace('distance_', '')
      }

      exercises.push(exercise)
    }
  }

  return exercises
}

const SET_SUMMARY_FIELDS = new Set(['sets', 'reps', 'weight', 'duration', 'rest', 'value'])
const EXERCISE_TEXT_FIELDS = new Set([
  'name',
  'notes',
  'movementPattern',
  'intent',
  'videoUrl',
  'libraryExerciseId',
  'targetMuscleGroups',
  'loadMode'
])

/** Set rows hold bare seconds; other text, such as a range, stays as written. */
function inSeconds(duration: string) {
  const seconds = strengthDurationSeconds(duration)
  return seconds == null ? duration : String(Math.round(seconds))
}

/** Sets one summary field on the set rows of an exercise, which everything else is read from. */
function patchSetRows(step: any, field: string, value: string | undefined, path: string) {
  const current = normalizeStep(step, 0, 0)
  const mode: string = current.prescriptionMode
  const rows: any[] = current.setRows
  const refuse = (reason: string): never => {
    throw new Error(
      `Nothing was saved: ${reason} Change the sets under "${path}.setRows" (value, loadValue, restOverride), and "${path}.prescriptionMode" for another kind of prescription.`
    )
  }
  // "12,5" is one number, "40, 50" is one value per set.
  if (value !== undefined && /,\s|;|,.*,/.test(value)) refuse('A list of values is ambiguous.')

  if (field === 'sets') {
    const count = Number(value)
    if (!Number.isInteger(count) || count < 1 || count > MAX_STRENGTH_SETS) {
      refuse(`"sets" has to be a whole number from 1 to ${MAX_STRENGTH_SETS}.`)
    }
    step.setRows = normalizeStrengthSetRows(rows, count, rows[rows.length - 1])
  } else if (field === 'rest') {
    step.defaultRest = value || ''
    step.setRows = rows.map((row) => ({ ...row, restOverride: '' }))
  } else if (field === 'weight') {
    const named = inferLoadMode(value)
    const unit = named.slice(-2)
    const isOtherUnit =
      ['kg', 'lb'].includes(unit) &&
      current.loadMode.startsWith('weight_') &&
      !current.loadMode.endsWith(unit)
    if (value && (current.loadMode === 'none' || isOtherUnit)) step.loadMode = named
    step.setRows = rows.map((row) => ({ ...row, loadValue: value || '' }))
  } else {
    const isFitting =
      field === 'duration'
        ? mode === 'duration'
        : field === 'value'
          ? mode.startsWith('distance_')
          : mode !== 'duration'
    if (!isFitting) refuse(`"${field}" does not fit an exercise prescribed in ${mode}.`)
    const isPerSide = /\/side/i.test(value || '')
    if (isPerSide) step.prescriptionMode = 'reps_per_side'
    step.setRows = rows.map((row) => ({
      ...row,
      value:
        field === 'duration' ? inSeconds(value || '') : (value || '').replace(/\/side/i, '').trim()
    }))
  }
  Reflect.deleteProperty(step, field)
}

/**
 * The flat `exercises` of a workout with blocks, and fields such as `weight` on a block step, only
 * summarize the set rows. Applies a patch of one of them to the rows; false leaves it to the caller.
 */
export function applyStrengthSummaryPatch(
  structure: any,
  path: string[],
  operation: { op: string; value?: unknown }
): boolean {
  const blocks: any[] = Array.isArray(structure?.blocks) ? structure.blocks : []
  const entries = blocks.flatMap((block, blockIndex) =>
    (block?.steps || []).map((step: any, stepIndex: number) => ({
      step,
      path: `blocks.${blockIndex}.steps.${stepIndex}`
    }))
  )
  if (!entries.length) return false

  const [root, index, field] = path
  let target: { step: any; path: string } | undefined
  let name: string
  if (root === 'exercises') {
    const exercise = structure.exercises?.[Number(index)]
    target =
      entries.find((entry) => exercise?.id && entry.step.id === exercise.id) ??
      (exercise && exercise.name !== entries[Number(index)]?.step.name
        ? undefined
        : entries[Number(index)])
    name = field || ''
    const isField = SET_SUMMARY_FIELDS.has(name) || EXERCISE_TEXT_FIELDS.has(name)
    if (!target || path.length !== 3 || !isField) {
      throw new Error(
        `Nothing was saved: "${path.join('.')}" is only a summary of the blocks. Add, remove or change exercises under ${
          target ? `"${target.path}"` : '"blocks.<block>.steps.<step>"'
        }, and their sets under its "setRows".`
      )
    }
  } else {
    if (root !== 'blocks' || path.length !== 5 || path[2] !== 'steps') return false
    name = path[4]!
    target = entries.find((entry) => entry.path === path.slice(0, 4).join('.'))
    if (!target || !SET_SUMMARY_FIELDS.has(name)) return false
  }

  const isRemoval = operation.op === 'remove'
  if (EXERCISE_TEXT_FIELDS.has(name)) {
    if (isRemoval) Reflect.deleteProperty(target.step, name)
    else target.step[name] = operation.value
    return true
  }

  const value = normalizeValue(operation.value)
  const clears = isRemoval || operation.value === ''
  if (value === undefined && !clears) {
    throw new Error(
      `Nothing was saved: "${name}" needs one text or number. Change single sets under "${target.path}.setRows".`
    )
  }
  patchSetRows(target.step, name, isRemoval ? undefined : value, target.path)
  return true
}

export function normalizeStructuredStrengthWorkout(structuredWorkout: any) {
  const blocks = normalizeStructuredStrengthBlocks(
    structuredWorkout?.blocks,
    structuredWorkout?.exercises,
    structuredWorkout?.steps
  )

  // Strength workouts use `blocks` as the canonical representation. If we keep legacy `steps`
  // alongside normalized blocks, downstream metrics + export validation can double-count or
  // incorrectly reject exports based on step-level targets.
  const { steps: _steps, ...rest } = structuredWorkout || {}

  return {
    ...rest,
    blocks,
    exercises: flattenStrengthBlocksToExercises(blocks)
  }
}

const PRESCRIPTION_UNITS: Record<string, string> = {
  reps: 'reps',
  distance_meters: 'm',
  distance_km: 'km',
  distance_ft: 'ft',
  distance_yd: 'yd',
  distance_miles: 'miles'
}

const LOAD_UNITS: Record<string, string> = {
  weight_kg: 'kg',
  weight_lb: 'lb',
  weight_per_side_kg: 'kg/side',
  weight_per_side_lb: 'lb/side'
}

const PLAIN_NUMBER = /^\d+([.,]\d+)?(\s*-\s*\d+([.,]\d+)?)?$/

/** A decimal comma would be read back as the end of the value. */
const withDecimalPoint = (value: string) => value.replace(/,/g, '.')

/** The editor saves a bare number and keeps its unit in the load mode. */
function formatSetLoad(value: unknown, loadMode: unknown) {
  const load = String(value ?? '').trim()
  const unit = LOAD_UNITS[String(loadMode)]
  return unit && PLAIN_NUMBER.test(load) ? `${withDecimalPoint(load)} ${unit}` : load
}

function formatSetAmount(value: unknown, prescriptionMode: string) {
  const amount = String(value ?? '').trim()
  if (!amount) return ''
  if (prescriptionMode === 'duration') {
    // Durations are saved in seconds. Text such as "1 min" already has its unit, but "1m" would
    // read as a distance.
    if (PLAIN_NUMBER.test(amount)) return `${withDecimalPoint(amount)} s`
    return amount.replace(/(\d),(?=\d)/g, '$1.').replace(/(\d)\s*m$/i, '$1 min')
  }
  if (prescriptionMode === 'reps_per_side') return `${amount}/side reps`
  const unit = PRESCRIPTION_UNITS[prescriptionMode] || 'reps'
  // In repetitions a comma separates a list.
  if (!prescriptionMode.startsWith('distance_')) return `${amount} ${unit}`
  // "30 m" already has its unit, and a second one would not be read back.
  if (/\d\s*[a-z]+$/i.test(amount)) return withDecimalPoint(amount)
  return `${PLAIN_NUMBER.test(amount) ? withDecimalPoint(amount) : amount} ${unit}`
}

function readExerciseSets(exercise: any) {
  const mode =
    [exercise?.prescriptionMode, exercise?.prescriptionType].find((value) =>
      STRENGTH_PRESCRIPTION_MODES.has(value)
    ) || inferLegacyPrescriptionMode(exercise)
  const rows: any[] = exercise?.setRows?.length
    ? exercise.setRows
    : normalizeStrengthSetRows([], normalizePositiveInt(exercise?.sets), {
        value: inferLegacyValue(exercise, mode) || normalizeValue(exercise?.value),
        loadValue: normalizeValue(exercise?.weight)
      })
  return rows.map((row) => ({
    amount: formatSetAmount(row?.value, mode),
    load: formatSetLoad(row?.loadValue, exercise?.loadMode),
    rest: String(row?.restOverride ?? '').trim()
  }))
}

const GROUP_TITLES: Record<string, string> = { superset: 'Superset', circuit: 'Circuit' }

const toOneLine = (value: unknown) =>
  String(value ?? '')
    .replace(/\s*\n\s*/g, ' ')
    .trim()

/** Lines starting with ">" are read back neither as exercises nor as their sets. */
function formatBlockHeader(block: any, durationSec = 0): string {
  const group = GROUP_TITLES[block?.type]
  const title = toOneLine(block?.title)
  const name = group
    ? `> ${group}${title && title !== group ? `: ${title}` : ''}`
    : `> Block${title ? `: ${title}` : ''}`
  const length = durationSec % 60 ? `${durationSec} s` : `${durationSec / 60} min`
  const heading = durationSec ? `${name} | ${length}` : name
  const notes = toOneLine(block?.notes)
  return notes ? `${heading}\n> ${notes}` : heading
}

function formatExerciseText(exercise: any): string {
  const lines = [`- **${exercise.name}**`]
  const sets = readExerciseSets(exercise)
  const first = sets[0]!
  const isUniform = sets.every(
    (set) => set.amount === first.amount && set.load === first.load && set.rest === first.rest
  )
  if (isUniform) {
    const amount = first.amount ? ` x ${first.amount}` : ''
    lines.push(`  - ${sets.length} sets${amount}${first.load ? ` @ ${first.load}` : ''}`)
  } else {
    lines.push(`  - ${sets.length} sets`)
    sets.forEach((set, index) => {
      // A number alone would be read back as repetitions.
      const load = set.load && !set.amount ? `@ ${set.load}` : set.load
      const details = [set.amount, load, set.rest && `rest ${set.rest}`].filter(Boolean).join(', ')
      if (details) lines.push(`  - Set ${index + 1}: ${details}`)
    })
  }
  const rest = (isUniform && first.rest) || exercise.defaultRest || exercise.rest
  if (rest) lines.push(`  - Rest: ${rest}`)
  // One line, because only that line is read back as the note.
  if (exercise.notes) lines.push(`  - Note: ${exercise.notes.replace(/\s*\n\s*/g, ' ')}`)
  return lines.join('\n')
}

/** The exercises of a strength workout as text for Intervals.icu, which has no fields for them. */
export function formatStrengthWorkoutText(structuredWorkout: any): string {
  // Blocks hold every set. The flat exercises only have a summary of them.
  const blocks: any[] = structuredWorkout?.blocks || []
  if (!blocks.some((block) => block?.steps?.length)) {
    return (structuredWorkout?.exercises || []).map(formatExerciseText).join('\n\n')
  }

  const parts: string[] = []
  // Without a heading of its own, a block would read as part of the one before it.
  let followsHeading = false
  for (const block of blocks) {
    const exercises = (block?.steps || []).map(formatExerciseText)
    // A timed warm-up, say, can have no exercises, or exercises without amounts. Then only the
    // heading says how long it takes.
    const lacksAmounts = (block?.steps || []).some((step: any) =>
      readExerciseSets(step).some((set) => !set.amount)
    )
    const standaloneSec =
      !exercises.length || lacksAmounts ? normalizePositiveInt(block?.durationSec) || 0 : 0
    const hasHeading = Boolean(
      GROUP_TITLES[block?.type] || toOneLine(block?.notes) || standaloneSec
    )
    if (hasHeading || (followsHeading && exercises.length)) {
      const header = formatBlockHeader(block, standaloneSec)
      if (exercises.length) exercises[0] = `${header}\n${exercises[0]}`
      else exercises.push(header)
    }
    if (exercises.length) followsHeading = hasHeading
    parts.push(...exercises)
  }
  return parts.join('\n\n')
}
