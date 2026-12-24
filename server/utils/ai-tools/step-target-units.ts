type Metric = 'power' | 'heartRate'

/** The unit the rest of the app uses for what the model wrote, or null when it is unknown. */
function canonicalUnits(metric: Metric, label: string, highest: number): string | null {
  const text = label.trim().toLowerCase()
  if (text.includes('zone') || /^z\d?$/.test(text)) {
    return metric === 'power' ? 'power_zone' : 'hr_zone'
  }
  const isPercent = /%|percent|pct|relative/.test(text)
  if (metric === 'power') {
    if (isPercent || text === 'ftp') return '%'
    if (/^w(att)?s?$/.test(text)) return 'w'
    return !text && highest > 200 ? 'w' : null
  }
  if (/hrr|reserve/.test(text)) return null
  if (text.includes('bpm') || (highest > 120 && (!text || text === 'hr'))) return 'bpm'
  if (/lthr|threshold|\bthr\b/.test(text)) return 'LTHR'
  if (text.includes('max') || text.includes('hr')) return 'HR'
  return isPercent ? 'LTHR' : null
}

const toNumber = (value: unknown) =>
  typeof value === 'string' && value.trim() && Number.isFinite(Number(value))
    ? Number(value)
    : value

/** The unit as the model wrote it: `mode` says which percentage a bare "%" of heart rate means. */
function unitLabel(metric: Metric, { units, mode }: Record<string, any>) {
  const isBarePercent = /^(%|percent|pct)$/i.test(String(units).trim())
  if (metric === 'heartRate' && isBarePercent && /max/i.test(String(mode))) return String(mode)
  return String(units || mode || '')
}

/** The unit that follows the same number in the text of the step, as in "8 min at 95% FTP". */
function unitFromText(metric: Metric, text: string, highest: number): string {
  const number = String(highest).replace('.', '\\.')
  const match = new RegExp(
    `(?<![\\d.])${number}\\s*(%[^\\d,;.()]*|w(?:atts?)?\\b|bpm\\b)`,
    'i'
  ).exec(text)
  const unit = match?.[1]?.trim() ?? ''
  if (!unit.startsWith('%')) return unit
  const isHeartRate = /hr|heart|max|threshold/i.test(unit) && !/ftp/i.test(unit)
  if (metric === 'power') return isHeartRate ? '' : '%'
  return isHeartRate ? unit : ''
}

/** Other ways to write `{ value }` and `{ range: { start, end } }`. */
function readTarget(raw: unknown): Record<string, any> | null {
  const input = toNumber(raw)
  if (typeof input === 'number') return { value: input }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null

  const { start, end, ...target } = input as Record<string, any>
  const range = Array.isArray(target.range)
    ? { start: target.range[0], end: target.range[1] }
    : target.range || (start !== undefined && end !== undefined ? { start, end } : null)
  if (range) target.range = { ...range, start: toNumber(range.start), end: toNumber(range.end) }
  if (target.value !== undefined) target.value = toNumber(target.value)
  if (target.value == null && !range && typeof target.zone === 'number') {
    target.value = target.zone
    target.units = 'zone'
  }
  return target
}

const mapNumbers = (target: Record<string, any>, map: (value: number) => number) => {
  const apply = (value: unknown) => (typeof value === 'number' ? map(value) : value)
  if (target.value != null) target.value = apply(target.value)
  if (target.range) {
    target.range = {
      ...target.range,
      start: apply(target.range.start),
      end: apply(target.range.end)
    }
  }
}

const UNITS_HELP = {
  power: '"%" (of FTP), "w" or "power_zone"',
  heartRate: '"LTHR" (% of threshold), "HR" (% of maximum), "bpm" or "hr_zone"'
}

/**
 * The model names the unit of a target in its own words, such as `mode: "percentFtp"`, or leaves
 * it out. Saved like that, 95 % of FTP becomes 95 watts for an athlete without an FTP. Writes the
 * unit the app knows into the power and heart rate of a step, and returns an error when a number
 * could mean several things and `text`, the words around the step, doesn't say which. Pace has its
 * own rules in `workout-targeting.ts`.
 */
export function labelStepTargetUnits(step: any, text = ''): string | null {
  if (!step || typeof step !== 'object') return null
  for (const metric of ['power', 'heartRate'] as const) {
    const target = readTarget(step[metric])
    if (!target) continue

    const numbers = [target.value, target.range?.start, target.range?.end].filter(
      (value): value is number => typeof value === 'number'
    )
    if (numbers.length === 0) continue
    const highest = Math.max(...numbers)
    const label = unitLabel(metric, target) || unitFromText(metric, text, highest)
    const units = canonicalUnits(metric, label, highest)
    if (units) {
      target.units = units
      delete target.mode
      // The other percentages are converted together with the athlete's thresholds
      if (units === 'HR') mapNumbers(target, (value) => (value > 3 ? value / 100 : value))
    } else if (highest > 3) {
      return `Nothing was saved: a ${metric} target has no known units. Call the tool again and set units to ${UNITS_HELP[metric]}.`
    }
    step[metric] = target
  }
  return null
}

/** `labelStepTargetUnits` for all steps of a structure, nested ones included. */
export function labelTargetUnits(structure: any, parentText = ''): string | null {
  for (const step of Array.isArray(structure?.steps) ? structure.steps : []) {
    const text = [step?.name, step?.description, parentText].filter(Boolean).join('; ')
    const error = labelStepTargetUnits(step, text) || labelTargetUnits(step, text)
    if (error) return error
  }
  return null
}
