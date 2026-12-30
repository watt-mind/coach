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
  // "% of max bpm" is a percentage that names the unit of what it is a percentage of, but "bpm
  // (85% LTHR)" next to 145 is beats
  if (
    (text.includes('bpm') && (!isPercent || highest > 120)) ||
    (highest > 120 && (!text || text === 'hr'))
  ) {
    return 'bpm'
  }
  if (/lthr|threshold|\bthr\b/.test(text)) return 'LTHR'
  if (text.includes('max') || text.includes('hr')) return 'HR'
  return isPercent ? 'LTHR' : null
}

const PERCENT_STRING = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/

const toNumber = (value: unknown) => {
  if (typeof value !== 'string' || !value.trim()) return value
  const number = Number(PERCENT_STRING.exec(value)?.[1] ?? value)
  return Number.isFinite(number) ? number : value
}

const isPercentString = (value: unknown) => typeof value === 'string' && PERCENT_STRING.test(value)

/** The unit as the model wrote it: `mode` says which percentage a bare "%" of heart rate means. */
function unitLabel(metric: Metric, { units, mode }: Record<string, any>) {
  const isBarePercent = /^(%|percent|pct)$/i.test(String(units).trim())
  if (metric === 'heartRate' && isBarePercent && /max|percent_?hrr?$|reserve/i.test(String(mode))) {
    return String(mode)
  }
  return String(units || mode || '')
}

const FTP_WORDS = /^(ftp|threshold power)\b/
const LTHR_WORDS = /^(lthr|(lactate )?threshold (hr|heart rate))\b(?!\s*reserve)/
const MAX_HR_WORDS = /^(hr ?max|max(imum|imal)? (hr|heart rate))\b(?!\s*reserve)/
/** What can follow a percentage that doesn't say what it is a percentage of. */
const BARE_PERCENT = /^($|[-,;.)/]|(with|w\/|for|then|and)(?!\w))/
/** Words, in the languages of the app, that show that a bare percentage isn't one of FTP. */
const OTHER_PERCENT =
  /\b(hr|hrr|lthr|map|vo2|max|cadence|rpm|grade|gradient|incline|slope|climb|hill|pace|fc|fcm)|heart|puls|frequen|fréquence|herz|cardi|steig|pente|pendi|emelk|reserv|心|脈|脉|坡|勾配/i

/**
 * The unit that stands next to the numbers of a target in the text of its step, as in "8 min at
 * 95% FTP". Null when the text doesn't mention them, '' when it isn't clear.
 */
function unitFromText(metric: Metric, text: string, numbers: number[]): string | null {
  const [lowest, highest] = [Math.min(...numbers), Math.max(...numbers)]
  const number = String(highest).replace('.', '\\.')
  const matches = text.matchAll(
    new RegExp(
      `(?<![\\d.,])${number}\\s*(%|percent\\b|w(?:atts?)?\\b(?!\\s*(?:/|per\\b|[·.*]?\\s*kg))|bpm\\b)`,
      'gi'
    )
  )
  const found = new Set<string>()
  let isOtherMetric = false
  for (const match of matches) {
    const rangeStart = /([\d.]+)\s*%?\s*(?:-|–|to)\s*$/.exec(text.slice(0, match.index))
    if (rangeStart && lowest !== highest && Number(rangeStart[1]) !== lowest) {
      found.add('')
      continue
    }
    const unit = match[1]!.toLowerCase()
    if (unit !== '%' && unit !== 'percent') {
      if ((unit === 'bpm') === (metric === 'heartRate')) found.add(unit)
      else isOtherMetric = true
      continue
    }
    const rest = text
      .slice(match.index + match[0].length)
      .toLowerCase()
      .replace(/^\s*\(?\s*(of )?((your|my|the) )?/, '')
    if (FTP_WORDS.test(rest)) {
      if (metric === 'power') found.add('%')
      else isOtherMetric = true
    } else if (LTHR_WORDS.test(rest)) {
      if (metric === 'heartRate') found.add('LTHR')
      else isOtherMetric = true
    } else if (MAX_HR_WORDS.test(rest)) {
      if (metric === 'heartRate') found.add('max')
      else isOtherMetric = true
    } else {
      const isBare = highest >= 40 && BARE_PERCENT.test(rest) && !OTHER_PERCENT.test(text)
      found.add(metric === 'power' && isBare ? '%' : '')
    }
  }
  if (found.size === 0) return isOtherMetric ? '' : null
  return found.size === 1 ? [...found][0]! : ''
}

/** Other ways to write `{ value, units }` and `{ range: { start, end }, units }`. */
export function readTarget(
  raw: unknown
): { target: Record<string, any>; hasPercentSign: boolean } | null {
  const input = toNumber(raw)
  if (typeof input === 'number') {
    return { target: { value: input }, hasPercentSign: isPercentString(raw) }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null

  const { start, end, min, max, unit, hadPercentSign, ...target } = input as Record<string, any>
  if (unit !== undefined) target.units ??= unit
  const written = Array.isArray(target.range)
    ? { start: target.range[0], end: target.range[1] }
    : target.range || { start: start ?? min, end: end ?? max }
  const { min: rangeMin, max: rangeMax, ...range } = written
  range.start ??= rangeMin
  range.end ??= rangeMax
  const hasRange = !!target.range || (range.start !== undefined && range.end !== undefined)
  const hasPercentSign =
    !!hadPercentSign || [target.value, range.start, range.end].some(isPercentString)

  if (hasRange) target.range = { ...range, start: toNumber(range.start), end: toNumber(range.end) }
  if (target.value !== undefined) target.value = toNumber(target.value)
  if (target.value == null && !hasRange && typeof target.zone === 'number') {
    target.value = target.zone
    target.units = 'zone'
  }
  return { target, hasPercentSign }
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
 * could mean several things and `texts`, those of the step and then of its parents, don't say
 * which. Pace has its own rules in `workout-targeting.ts`.
 */
export function labelStepTargetUnits(step: any, texts: string[] = []): string | null {
  if (!step || typeof step !== 'object') return null
  for (const metric of ['power', 'heartRate'] as const) {
    const read = readTarget(step[metric])
    if (!read) continue
    const { target, hasPercentSign } = read

    const numbers = [target.value, target.range?.start, target.range?.end].filter(
      (value): value is number => typeof value === 'number'
    )
    if (numbers.length === 0) continue
    const highest = Math.max(...numbers)
    let label = unitLabel(metric, target) || null
    for (const text of texts) label ??= unitFromText(metric, text, numbers)
    // "95%" says it is a percentage; the text of the step can still say of what
    if (!label && hasPercentSign) label = '%'
    let units = label === '' ? null : canonicalUnits(metric, label ?? '', highest)
    // "85%" labelled as beats or watts contradicts itself
    if (hasPercentSign && (units === 'bpm' || units === 'w')) units = null
    if (units) {
      target.units = units
      delete target.mode
      // The other percentages are converted together with the athlete's thresholds
      if (units === 'HR') mapNumbers(target, (value) => (value > 3 ? value / 100 : value))
    } else if (highest > 3) {
      const where = step.name ? `the ${metric} target of step "${step.name}"` : `a ${metric} target`
      return `Nothing was saved: ${where} has no known units. Call the tool again and set units to ${UNITS_HELP[metric]}.`
    }
    step[metric] = target
  }
  return null
}

/** `labelStepTargetUnits` for all steps of a structure, nested ones included. */
export function labelTargetUnits(structure: any, parentTexts: string[] = []): string | null {
  for (const step of Array.isArray(structure?.steps) ? structure.steps : []) {
    const texts = [[step?.name, step?.description].filter(Boolean).join('; '), ...parentTexts]
    const error = labelStepTargetUnits(step, texts) || labelTargetUnits(step, texts)
    if (error) return error
  }
  return null
}

/**
 * Writes the lengths of new steps under the names the app reads. Returns an error when a step says
 * two different things.
 */
export function readStepLengthNames(structure: any): string | null {
  for (const step of Array.isArray(structure?.steps) ? structure.steps : []) {
    if (!step || typeof step !== 'object') continue
    for (const [name, ...others] of [
      ['durationSeconds', 'durationSec', 'duration'],
      ['distance', 'distanceMeters']
    ] as const) {
      const written = [name, ...others].filter((key) => step[key] != null)
      if (!written.length) continue
      const values = new Set(written.map((key) => Number(step[key])))
      if (values.size > 1) {
        return `Nothing was saved: a step has different values in ${written.join(' and ')}. Set only ${name}.`
      }
      step[name!] = [...values][0]
      for (const key of others) Reflect.deleteProperty(step, key)
    }
    const error = readStepLengthNames(step)
    if (error) return error
  }
  return null
}
