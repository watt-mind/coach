import { isDeepStrictEqual } from 'node:util'
import { followsNumberLabel } from '../../shared/number-labels'
import { extractSwimDistanceFromText } from './swim-structure'
import { normalizeWorkoutSport } from '../../shared/workout-support-matrix'

export interface ParsedWorkoutStep {
  type: 'Warmup' | 'Active' | 'Rest' | 'Cooldown'
  name?: string
  durationSeconds?: number
  distance?: number
  power?: {
    value?: number
    range?: { start: number; end: number }
    ramp?: boolean
    units?: string
  }
  heartRate?: {
    value?: number
    range?: { start: number; end: number }
    ramp?: boolean
    units?: string
  }
  pace?: {
    value?: number
    range?: { start: number; end: number }
    ramp?: boolean
    units?: string
  }
  cadence?: number
  cadenceRange?: { start: number; end: number }
  rpe?: number
  rpeCue?: boolean
  /** Only where the text tells which of two targets goes first. */
  primaryTarget?: 'rpe'
  stroke?: string
  equipment?: string[]
  /** Time from one start of a swim to the next. */
  sendoffSeconds?: number
  reps?: number
  steps?: ParsedWorkoutStep[]
}

const PACE_UNITS = String.raw`km|kilomet(?:er|re)s?|mi(?:les?)?|m(?:trs?|et(?:er|re)s?)?|y(?:r?ds?|ards?)?`
/** "/km", " min/mi", "/100 yards" or " per 500m" */
const PER_DISTANCE = String.raw`\s*(?:min\s*)?(?:\/|\bper\b)\s*(\d+)?\s*(${PACE_UNITS})\b`
/** "5:00/km", "4:45-5:00 min/km" or, with a unit on both ends, "8:00/mi - 5:30/km" */
const TIMED_PACE = new RegExp(
  String.raw`(?:\bramp\s+)?(?:(?:\bat|@)\s*)?\b(\d{1,2}):([0-5]\d(?:[.,]\d+)?)(?:(?:${PER_DISTANCE})?\s*[-–]\s*(\d{1,2}):([0-5]\d(?:[.,]\d+)?))?${PER_DISTANCE}(?:\s+pace\b)?`,
  'i'
)

/**
 * Not the "500m" of "2:00/500m", also in a protected name, nor the "4 mile" of "1/4 mile", but the
 * "10m" of "Warm up / 10m".
 */
const NOT_PER = String.raw`(?<!(?::\d{2}(?:[.,]\d+)?-?|\bx)\s*(?:min\s*)?\/\s*|\d\/|\bper\s*)`
/** Not the "12 km" of "12 km/h". */
const NOT_SPEED = String.raw`(?!\s*\/\s*(?:h|s|min)\b)`
const SPACED_TIME = new RegExp(
  String.raw`${NOT_PER}(?<![\w.:])(\d+(?:\.\d+)?)\s+([hms])(?![\w/])`,
  'gi'
)
const LENGTH = new RegExp(
  String.raw`${NOT_PER}\b\d+(?:\.\d+)?(?:(?:h|m|s)(?:\d+[ms])*|\s*(?:km|mi(?:les?)?|mtrs?|y(?:r?ds?|ards?)?)${NOT_SPEED})\b`,
  'i'
)
const TIMES = new RegExp(
  String.raw`${NOT_PER}\b(?:\d+h(?:\d+m)?(?:\d+s)?|\d+m(?:\d+s)?|\d+s)\b`,
  'gi'
)
const DISTANCE = new RegExp(
  String.raw`${NOT_PER}\b(\d+(\.\d+)?)\s*(km|mi(?:les?)?|y(?:r?ds?|ards?)?|mtr|mtrs|m)\b${NOT_SPEED}`,
  'i'
)

function paceMeters(amount: string | undefined, unit: string): number {
  const name = unit.toLowerCase()
  if (name.startsWith('k')) return (Number(amount) || 1) * 1000
  if (name.startsWith('mi')) return (Number(amount) || 1) * 1609.344
  // "/m" alone says nothing: it may stand for a mile or a metre.
  return Number(amount) * (name.startsWith('y') ? 0.9144 : 1)
}

/** m/s from a match of TIMED_PACE. A ramp keeps its direction. */
function timedPace(match: RegExpMatchArray): ParsedWorkoutStep['pace'] | null {
  const [, minutes, seconds, amount, unit, endMinutes, endSeconds, lastAmount, lastUnit] = match
  const speed = (min: string, sec: string, meters: number) =>
    Number((meters / (Number(min) * 60 + Number(sec.replace(',', '.')))).toFixed(4))
  const lastMeters = paceMeters(lastAmount, lastUnit!)
  const speeds = [speed(minutes!, seconds!, unit ? paceMeters(amount, unit) : lastMeters)]
  if (endMinutes) speeds.push(speed(endMinutes, endSeconds!, lastMeters))
  if (!speeds.every((value) => Number.isFinite(value) && value > 0)) return null
  if (speeds.length < 2) return { value: speeds[0], units: 'm/s' }
  if (/^ramp\b/i.test(match[0])) {
    return { range: { start: speeds[0]!, end: speeds[1]! }, ramp: true, units: 'm/s' }
  }
  return { range: { start: Math.min(...speeds), end: Math.max(...speeds) }, units: 'm/s' }
}

/** The word "ramp" says something only in front of a range. */
const withoutPace = (match: RegExpMatchArray, pace: ParsedWorkoutStep['pace']) =>
  !pace?.ramp && /^ramp\b/i.test(match[0]) ? 'ramp ' : ''

/**
 * "400m" on a run. Intervals.icu reads "m" as minutes, but a track or road distance is meant when
 * the line has a pace, or when that many minutes would be longer than three hours. Only an amount
 * that cannot be minutes at all may be an uneven one, such as "1609m". All repeats of a set count.
 */
function runMeters(token: string, hasPace: boolean, reps = 1): number | null {
  const amount = Number(token.match(/^(\d+)m$/i)?.[1])
  const isEven = amount >= 100 && amount % 50 === 0
  return amount > 600 || (isEven && (hasPace || amount * reps > 180)) ? amount : null
}

const SECTION_HEADER = /^(?:Warmup|Cooldown|Main Set|Intervls|Workout)$/i
const REPEAT_LINE = /^(?:-\s*)?\d+\s*x$/i

const AMOUNT =
  /(?<![\w.,:/])(?:\d{1,2}:\d{2}(?::\d{2})?(?![\d:]|\s*(?:-\s*\d{1,2}:\d{2}\s*)?(?:min\s*)?(?:\/|per\b))|(?:\d+(?:[.,]\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|seconds?|secs?|s|kilomet(?:er|re)s?|km|met(?:er|re)s?|mtrs?|miles?|mi|y(?:r?ds?|ards?)?|m)(?![a-z])\s*)+|(?:\d+\s*['′’](?:\s*\d+\s*(?:"|″|''))?|\d+\s*(?:"|″)))/giu
const TARGET = new RegExp(
  String.raw`(?:\d+(?:[.,]\d+)?\s*[-–]\s*)?\d+(?:[.,]\d+)?\s*(?:%|w(?:atts?)?\b|bpm\b|rpm\b|m\/s\b)|\bz(?:one\s*)?[1-9](?:\s*[-–]\s*z?[1-9])?\b|\brpe\s*\d+(?:[.,]\d+)?|\d{1,2}:\d{2}(?:[.,]\d+)?(?:\s*[-–]\s*\d{1,2}:\d{2}(?:[.,]\d+)?)?\s*(?:min\s*)?(?:\/|per\b)\s*\d*\s*(?:${PACE_UNITS})\b`,
  'giu'
)
const STEP_WORDS =
  /\b(?:at|in|of|to|ramp|ftp|lthr|hr|max|pace|power|cadence|warm(?:[ -]?up)?|cool(?:[ -]?down)?|rest|recover(?:y)?|easy|steady|endurance|tempo|threshold|hard|jog|float|on|off)\b/giu

/** Whether a line is about a duration or a distance, with little else than a target next to it. */
function looksLikeInterval(line: string) {
  if (line.length > 200) return false
  const text = line.replace(/^(?:[-*•–—·+]|\d+[.)](?=\s))\s*/u, '').replace(/^\d+\s*[x×]\s*/iu, '')
  const withoutTargets = text.replace(TARGET, ' ')
  const rest = withoutTargets.replace(AMOUNT, ' ')
  if (rest === withoutTargets) return false
  const words = rest.replace(STEP_WORDS, ' ').match(/[\p{L}\p{N}]+/gu) || []
  return words.length === 0 || (withoutTargets !== text && words.length <= 2)
}

/** "8x 100m": a whole set on one line. The rest of the line has to give the length of a repeat. */
const SET_PREFIX = /^([1-9]\d*)\s*[x×](?:\s+|(?=\d))(?=\S)/i

const CLOCK = String.raw`\d{1,2}:\d{2}|\d+m(?:\d+s)?|\d+\s*s`
const UNIT = String.raw`(?:h|m|s|km|mi(?:les?)?|mtrs?|y(?:r?ds?|ards?)?)`
/** The length of a rest: "0:20", "1m30s", "200m" or "0.5km". Not the "5:30" of "5:30-6:00/km". */
const REST_LENGTH = String.raw`(?:\d{1,2}:[0-5]\d(?!\s*(?:[-–]\s*\d|min|per\b))|\d+(?:[.,]\d+)?\s*${UNIT}(?:\d+[ms])*)(?![\w:]|\s*(?:\/|per\b))`
const REST_WORD = String.raw`(?:rest|recover(?:y)?)\b`
/** In "50m rest 15s" the length behind the word is the rest, and "50m" is the swim. */
const NO_CLOCK_BEHIND = String.raw`(?!\s*:?\s*(?:${CLOCK})(?![\w:/]))`
/** What can stand between the word and the length: "recovery jog 200m", "2m of easy recovery". */
const REST_CUE = String.raw`(?:of|for|easy|light|slow|gentle|full|complete|active|passive|jog(?:ging)?|walk(?:ing)?|float|swim(?:ming)?|spin(?:ning)?)\b`
const REST_CUES = String.raw`(?:\s+${REST_CUE})`
const NO_LENGTH_BEHIND = String.raw`(?!${REST_CUES}*\s*:?\s*${REST_LENGTH})`
/** The words of a rest with its length, on either side: "with 3m recovery", "(rest 200m". */
const REST_PART = new RegExp(
  String.raw`[\s,(+]*(?:\b(?:with|and)\s+|\bw\/\s*)?(?:\b${REST_WORD}(?:(?<=\(\s*\w+),)?(${REST_CUES}*)\s*:?\s*(${REST_LENGTH}(?:(?:(?<=h)\s[0-5]?\d\s?m|(?<=m)\s[0-5]?\d\s?s)(?![\w/]))?)|(?<![\w.,:/-])(${REST_LENGTH})(${REST_CUES}*)\s*${REST_WORD}${NO_LENGTH_BEHIND})`,
  'gi'
)
/** Words that make a step a recovery. */
const RECOVERY_LABELS = ['off', 'recover', 'recovery', 'easy', 'jog', 'float', 'rest']
const RECOVERY_LABEL = new RegExp(String.raw`^(?:${RECOVERY_LABELS.join('|')})(?!\S)`, 'i')
/** Words behind a rest that are about it and not about the work. */
const RECOVERY_CUE = new RegExp(String.raw`${RECOVERY_LABEL.source}|^(?:walk|jogg)(?:ing)?\b`, 'i')
/** What is done in a rest: a target next to one of these is the rest's, on either side of it. */
const MOVING_WORDS = String.raw`easy|light|slow|gentle|active|jog(?:ging)?|walk(?:ing)?|float|spin(?:ning)?`
const MOVING_CUE = new RegExp(String.raw`^(?:${MOVING_WORDS})(?![\p{L}\d])`, 'iu')
const MOVING_CUE_IN_CLAUSE = new RegExp(String.raw`\b(?:${MOVING_WORDS}|swim(?:ming)?)\b`, 'i')
/** The cue of "jog recovery 200m" and "jog 200m recovery", which ends the text in front of them. */
const CUE_BEFORE_CLAUSE = new RegExp(
  String.raw`\s(?:(?:${MOVING_WORDS})\s+)*(?:${MOVING_WORDS})$`,
  'i'
)
/**
 * From 85%, zone 3 or RPE 6 on, a target is that of the work: "4x 8m with 2m recovery easy 95%". A
 * range counts by its first number.
 */
const HARD_TARGET =
  /^(?:(?:8[5-9]|9\d|[12]\d\d)(?:[.,]\d+)?\s*(?:[-–]\s*[\d.,]+\s*)?%|z(?:one\s*)?[3-9]|rpe\s*(?:[6-9]|10))/i
/** The cue of a recovery at the start of a text. */
const CUES_AHEAD = new RegExp(String.raw`^,?(?:[\s/]+(?:${REST_CUE}|off\b))+`, 'i')
/** "1h 30m recovery" is one time with a name, not an hour and a rest. */
const SPLIT_TIME = /(?:\d\s*h\s+\d+\s*m|\d\s*m\s+[0-5]?\d\s*s)$/i
const SENDOFF = new RegExp(
  String.raw`[\s,(]*(?:\b(?:on|every|leaving|leave|send[\s-]?off|s\/o)\s*:?\s*(${CLOCK})(?![\w:]|\s*(?:[-–/]|min|per\b))|(?<![\w.,:/-])(${CLOCK})\s*send[\s-]?off\b${NO_CLOCK_BEHIND})\)?`,
  'i'
)

function clockSeconds(text: string) {
  const [, minutes, seconds] = text.match(/^(\d+):(\d+)$/) || []
  if (minutes) return Number(minutes) * 60 + Number(seconds)
  return [...text.matchAll(/(\d+)\s*([ms])/gi)].reduce(
    (sum, [, amount, unit]) => sum + Number(amount) * (unit!.toLowerCase() === 'm' ? 60 : 1),
    0
  )
}

/** A target with its label: "at 95% FTP". */
const LABELLED_TARGET = new RegExp(
  String.raw`(?:(?:\bat|@)\s*)?(?:${TARGET.source})(?:\s*(?:ftp|lthr|hr|pace)\b)?`,
  'giu'
)

const TARGET_AT_END = new RegExp(String.raw`\s+${LABELLED_TARGET.source}$`, 'iu')

/** The targets at the start of a text, as they are written: "ramp 85-95%", "at 95%-105% FTP". */
const TARGETS_AHEAD = new RegExp(
  String.raw`^(?:[\s,;–-]*(?:(?:\b(?:at|ramp|ftp|lthr|hr|pace)\b|@)\s*)*(?:${TARGET.source})(?:\s*[-–]\s*\d+(?![\d:])\s*%?)?(?:\s*(?:ftp|lthr|hr|pace)\b)?)+`,
  'iu'
)

/** The words of a text that are no target with its label, nor a stroke or equipment. */
const withoutTargets = (text: string) => text.replace(LABELLED_TARGET, '').replace(SWIM_FIELD, '')

const isRpm = (target: string) => /rpm$/i.test(target)

const hasHardTarget = (text: string) => targetsOf(text).some((target) => HARD_TARGET.test(target))

const hasWords = (text: string) => /[^\s,;.)]/.test(text)

/** Stroke and equipment as the editor writes them behind a swim: "[stroke: Kick]". */
const SWIM_FIELD = /\s*\[(stroke|equipment):\s*([^\]]*)\]/gi

const targetsOf = (text: string) => text.replace(SWIM_FIELD, '').match(TARGET) || []

const cueText = (text: string) =>
  text.replace(/^[\s,;:.()]*(?:(?:\b(?:at|of|for)(?![a-z])|@)\s*)?|[\s,;.)]+$/gi, '')

/** Where the bracket that is open at `from` closes, or -1. */
function closingBracket(text: string, from: number) {
  let depth = 1
  for (let index = from; index < text.length; index++) {
    if (text[index] === '(') depth++
    else if (text[index] === ')' && --depth === 0) return index
  }
  return -1
}

/** A rest as it is written in a line, from a match of REST_PART. */
function restClause(text: string, match: RegExpMatchArray) {
  const end = match.index! + match[0].length
  const closing = closingBracket(text, end)
  let start = match.index!
  let lead = ''
  let isInBrackets = closing >= 0 && match[0].includes('(')
  if (closing >= 0 && !isInBrackets) {
    // "(55% recovery 3m)": a target or cue in front belongs to the rest, but not the work itself.
    const open = text.lastIndexOf('(', start)
    const words = text.slice(open + 1, start)
    const others = ` ${words.replace(TARGET, ' ')}`.replace(
      new RegExp(String.raw`${REST_CUES}|\s(?:at\b|@|ftp\b|lthr\b|hr\b|pace\b)`, 'gi'),
      ''
    )
    if (open >= 0 && !words.includes(')') && !/[^\s,;]/.test(others)) {
      isInBrackets = true
      start = open
      lead = words
    }
  }
  return {
    start,
    end: isInBrackets ? closing + 1 : end,
    length: (match[2] || match[3])!,
    /** What stands inside the clause besides its word and length. */
    cues: [lead, match[1], match[4]].map((cue) => cueText(cue || '')).filter(Boolean),
    /** The text behind the length, up to the bracket that closes. */
    own: text.slice(end, closing < 0 ? undefined : closing),
    other: closing < 0 ? '' : text.slice(closing + 1),
    isInBrackets
  }
}

/** A text without its rests, and without the cue of a rest that ends it. */
const withoutRests = (text: string) =>
  [...text.matchAll(REST_PART)].reduceRight((left, match) => {
    const { start, end, isInBrackets } = restClause(left, match)
    const behind = left.slice(end)
    return left.slice(0, start) + (!isInBrackets && RECOVERY_CUE.test(behind.trim()) ? '' : behind)
  }, text)

type StepLine = {
  steps: ParsedWorkoutStep[]
  reps?: number
  /** The text of the work and of the rest, with " | " where something was taken out. */
  work: string
  rest?: string
}

/** Whether a text holds anything but one length. */
function hasUnclearLength(text: string) {
  // The separator keeps amounts apart that would read as one, such as "3m 110% 2m".
  const rest = text.replace(SWIM_FIELD, '').replace(TARGET, ' | ')
  const amounts = rest.match(AMOUNT) || []
  return (
    amounts.length !== 1 ||
    // "400m 90s" is two amounts, "1m 30s" is one.
    /\d{3,}\s*m\s+\d|m\s+(?:[6-9]\d|\d{3,})\s*s/i.test(amounts[0]!) ||
    /(?<![\w-])\d+\s*[x×](?![a-z])/i.test(rest) ||
    // "30s/30s" is work and rest
    /\d\s*[hms]\s*\/\s*\d/i.test(rest)
  )
}

/** A rest behind the length of a step that is in no form we read: "400m 5:00/km rest 2 min". */
const UNREAD_REST = new RegExp(
  String.raw`${REST_WORD}\s*:?\s*(?:\d[\d.,:]*\s*[-–]\s*)?(?:${AMOUNT.source})`,
  'giu'
)

/** The name of a step with a rest in it, which behind a length would be read as one. */
export const namesRest = (name: string) =>
  name.search(UNREAD_REST) >= 0 || name.search(REST_PART) >= 0

/**
 * Whether the length of the rest cannot be told from that of the work, because the hard target
 * stands in front of the second one: "8m recovery 95% 2m", "8m 2m 95% easy recovery".
 */
function isMixedWithRest(text: string, { steps, work, rest }: StepLine) {
  const [step, pause] = steps
  if (!rest) {
    const plain = text.replace(SET_PREFIX, '')
    return (
      new RegExp(String.raw`\b${REST_WORD}`, 'i').test(plain) &&
      (hasUnclearLength(plain) || /\dm\s+\d+\s*m(?!\w)/i.test(plain.replace(/(\d)\s+m\b/gi, '$1m')))
    )
  }
  const isRestFirst = /^\s*\|/.test(work)
  if (!isRestFirst || !step || !pause) return false
  const lengthAt = work.replace(TARGET, (target) => ' '.repeat(target.length)).search(LENGTH)
  return (
    hasHardTarget(work.slice(0, lengthAt)) &&
    ((pause.durationSeconds ?? 0) > (step.durationSeconds ?? Infinity) ||
      (pause.distance ?? 0) > (step.distance ?? Infinity))
  )
}

/** Whether a line has more in it than the length of its work, a rest and a send-off. */
function isUnclearLine(text: string, { steps, work, rest }: StepLine, isSwim: boolean) {
  const [step, pause] = steps
  if (hasHardTarget(text) && isMixedWithRest(text, { steps, work, rest })) return true
  if (SET_PREFIX.test(text)) {
    if (step!.durationSeconds && step!.distance) return true
    if (hasUnclearLength(work)) return true
  } else if (isSwim) {
    if (!rest) return false
  } else if (!rest) {
    const plain = work.replace(TARGET, (target) => ' '.repeat(target.length))
    const length = plain.match(LENGTH)
    return Boolean(
      length &&
      [...plain.matchAll(UNREAD_REST)].some(
        ({ index }) => index >= length.index! + length[0].length
      )
    )
  } else if (hasUnclearLength(work)) return true
  if (!rest || !pause) return false
  // Next to a distance, "50m" is neither a likely time nor certainly a distance.
  const isDoubtful = !isSwim && step!.distance && /^(?:2[5-9]|[3-9]\d)\s*m(?![\w])/i.test(rest)
  return Boolean(isDoubtful) || hasUnclearLength(rest)
}

/** "8 %" is the grade of a climb. "80 %" is a target. */
const SMALL_PERCENTAGE = /(?<![\d.,])1?\d(?:[.,]\d+)?\s+%/g

/** A share that says what it is of, as in "90% HR". One kept in a name has a hyphen: "90-% HR". */
const LABELLED_SHARE =
  /(ramp\s+)?(?<![\d.,])(\d+(?:[.,]\d+)?)(?:\s*%?\s*[-–]\s*(\d+(?:[.,]\d+)?))?\s*%\s*(ftp|lthr|hr|pace)\b(?!-)/gi

const LABEL_IN_FRONT = String.raw`\b(ftp|lthr|hr|pace)\s*[:@]?\s*(\d+(?:[.,]\d+)?(?:\s*%?\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*%)`
/** "HR 85% FTP 90%". Not "Threshold pace 90% LTHR", where the label of the share is behind it. */
const LABELS_IN_FRONT = new RegExp(
  String.raw`(?<!%\s*)${LABEL_IN_FRONT}(?:[\s,;/+&]*${LABEL_IN_FRONT})*(?!\s*(?:ftp|lthr|hr|pace)\b)`,
  'gi'
)

/** Watts per kilo are no target that a step can hold. In brackets they only explain one. */
const PER_KILO = /\d\s*w(?:atts?)?\s*\/\s*kg\b/i

/** Whether a target was left in the name: all of it, or the other end of a ramp. */
function hasUnreadTarget({ name, power, heartRate, pace, rpe }: ParsedWorkoutStep) {
  if (PER_KILO.test((name || '').replace(/\([^)]*\)/g, ' '))) return true
  if ((power || heartRate || pace || rpe) && !/\bramp\b/i.test(name || '')) return false
  const text = (name || '').replace(SMALL_PERCENTAGE, ' ')
  // Cadence is no intensity, and the name can repeat it.
  return (text.match(TARGET) || []).some((target) => !/rpm$/i.test(target))
}

/**
 * The hyphen in "Climb 6.5-%" or "Hold 200- W" keeps the number in the name: the editor text has it
 * where the parser would take the words of a name for a target.
 */
const NAME_UNIT = String.raw`(?=\s*(?:%|(?:w(?:atts?)?|bpm|rpm|m\/s)(?![a-z])))`
const NAME_PER_DISTANCE = String.raw`(?=\s*(?:min\s*)?(?:\/|per\b))`
const NAME_ZONE = String.raw`\b(z(?:one)?|rpe)`
/** "HR" and "Pace" in a name would say what the percentage behind the length is of. */
const NAME_METRIC = String.raw`\b(lthr|hr|pace)`

/** `withLabels` also keeps paces, zones and efforts, which are read only in some places. */
export function protectNameTargets(name: string, withLabels: boolean) {
  const text = name
    .replace(new RegExp(String.raw`(\d)${NAME_UNIT}`, 'gi'), '$1-')
    .replace(new RegExp(String.raw`${NAME_METRIC}\b(?!-)`, 'gi'), '$1-')
  // A ramp with a zone left in the name is refused, see `hasUnreadTarget`.
  if (!withLabels && !/\bramp\b/i.test(name)) return text
  return text
    .replace(new RegExp(String.raw`(\d:\d{2}(?:[.,]\d+)?)${NAME_PER_DISTANCE}`, 'gi'), '$1-')
    .replace(new RegExp(String.raw`${NAME_ZONE}(?=\s*\d)`, 'gi'), '$1-')
}

const SENDOFF_WORD = String.raw`\b(on|every|leaving|leave|send[\s-]?off|s\/o)`

/** For the name of a swim, where "on 2:00" would be read as its send-off. */
export const protectNameSendoffs = (name: string) =>
  name
    .replace(
      new RegExp(
        String.raw`(${SENDOFF_WORD}\s*:?\s*)(\d+)m(\d+)s\b|\b(\d+)m(\d+)s(?=\s*send[\s-]?off\b)`,
        'gi'
      ),
      (_, words = '', _word, minutes, seconds, minutesFirst, secondsFirst) =>
        `${words}${minutes ?? minutesFirst} min ${seconds ?? secondsFirst} sec`
    )
    .replace(new RegExp(String.raw`${SENDOFF_WORD}\s*:?\s*(?=\d{1,2}:\d{2}(?!\w))`, 'gi'), '$1-')
    .replace(/((?<!\w)\d{1,2}:\d{2})\s*(?=send[\s-]?off\b)/gi, '$1-')

/** For a name behind the length, where "rest 1:30" would be read as the rest of the step. */
export const protectNameRests = (name: string) =>
  name
    .replace(new RegExp(String.raw`\b(${REST_WORD}${REST_CUES}*)\s*:?\s*(?=\d)`, 'gi'), '$1-')
    .replace(new RegExp(String.raw`(\d:\d{2})(?=${REST_CUES}*\s*${REST_WORD})\s*`, 'gi'), '$1-')

const PROTECTED_SENDOFF = new RegExp(
  String.raw`${SENDOFF_WORD}-(?=\d{1,2}:\d{2}(?!\w))|((?<!\w)\d{1,2}:\d{2})-(?=send[\s-]?off\b)`,
  'gi'
)

const PROTECTED_REST = new RegExp(
  String.raw`\b(${REST_WORD}${REST_CUES}*)-(?=\d)|(\d:\d{2})-(?=(?:${REST_CUE}\s+)*${REST_WORD})`,
  'gi'
)

const replaceProtected = (text: string, replacement: '$1' | 'x', isSwim: boolean) =>
  (isSwim ? text.replace(PROTECTED_SENDOFF, replacement === 'x' ? 'x' : '$1$2 ') : text)
    .replace(PROTECTED_REST, replacement === 'x' ? 'x' : '$1$2 ')
    .replace(new RegExp(String.raw`(\d)-${NAME_UNIT}`, 'gi'), replacement)
    .replace(new RegExp(String.raw`(\d:\d{2}(?:[.,]\d+)?)-${NAME_PER_DISTANCE}`, 'gi'), replacement)
    .replace(new RegExp(String.raw`${NAME_ZONE}-(?=\s*\d)`, 'gi'), replacement)
    .replace(new RegExp(String.raw`${NAME_METRIC}-(?![\p{L}\d])`, 'giu'), replacement)

/** A word that a number belongs to, or "5 x"; not a unit, nor a word in front of a target. */
const NAME_BEFORE_NUMBER =
  /(?:[x×]|(?<![\p{L}\d-]|\d\s)(?!(?:ramp|warm-?up|cool-?down|at|from|power)\s)\p{L}+)\s+$/iu

/**
 * Writes numbers the way the patterns below read them: a point as the decimal sign, and whole
 * numbers for watts, beats and percentages, which the text of a workout has no decimals for.
 */
function normalizeNumbers(text: string, isSwim: boolean, isRide: boolean) {
  const seen = new Set<string>()
  return (
    text
      // French grouping spaces in distances, including pasted non-breaking spaces.
      .replace(
        /(?<![\p{L}\d.,:])([1-9]\d{0,2})([ \u00a0\u202f])(\d{3})(?=\s*(?:m(?:trs?)?|y(?:r?ds?|ards?)?)\b)/giu,
        (token, first, space, last, index) => {
          if (last.startsWith('0')) return first + last
          const before = text.slice(0, index)
          if (/\d\s*[-–—]\s*$/.test(before) || followsNumberLabel(before)) return token
          // Bare swim counts such as "4 100m" leave the distance on the right.
          if (index === 0 && isSwim && first !== '1') return token
          if (index !== 0 && space === ' ') return token
          return first + last
        }
      )
      // "1,500m" and "1.500m" are a thousand and more: nobody plans thousandths of a metre.
      .replace(
        /(?<![\d.,])([1-9]\d{0,2})[.,](\d{3})\s*(m(?:trs?)?|y(?:r?ds?|ards?)?)(?![a-z/])/gi,
        (token, thousands, rest, unit) =>
          // "402.336mtr" is a quarter mile.
          thousands.length === 3 && rest !== '000'
            ? token
            : `${thousands}${rest}${/^m/i.test(unit) ? 'mtr' : 'yd'}`
      )
      .replace(
        /(?<![\d.,])(\d+),(\d{1,4})(?=(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*(?:%|(?:km|mi(?:les?)?|m\/s|w(?:atts?)?|bpm|rpm|h)(?![a-z])(?!\/kg)))/gi,
        '$1.$2'
      )
      .replace(
        /(?<![\d.,])(\d+),(\d{1,4})(?=\s*(?:m(?:trs?)?|y(?:r?ds?|ards?)?|s)(?![a-z/]))/gi,
        '$1.$2'
      )
      .replace(/(\bRPE\s+\d),(\d)/gi, '$1.$2')
      // "10 m" is ten minutes like "10m", but "400 m" are metres. Nobody rides 45 of them.
      .replace(/(?<![\w.:/])(\d+)\s*h\s+(\d{1,2})\s*m(?![\w/])/gi, '$1h$2m')
      .replace(
        SPACED_TIME,
        (_, amount, unit) =>
          `${amount}${/m/i.test(unit) && Number(amount) >= (isRide ? 100 : 25) ? 'mtr' : unit.toLowerCase()}`
      )
      // Ranges are read with a plain hyphen and no spaces.
      .replace(/(?<=\d:\d{2})\s*–\s*(?=\d{1,2}:\d{2})/g, '-')
      .replace(/(?<=\bz[1-9])\s*[-–]\s*(?=z[1-9]\b)|(?<=\bz[1-9])–(?=[1-9]\b)/gi, '-')
      .replace(/(?<=\d)\s*–\s*(?=\d+(?:\.\d+)?\s*m\/s\b)/gi, '-')
      .replace(
        /(?<![\w.:/×])(\d+(?:\.\d+)?)\s*(%|w(?:atts?)?|bpm)?\s*[-–]\s*(\d+(?:\.\d+)?)\s*(%|(?:w(?:atts?)?|bpm)(?![a-z/]))/gi,
        (token, start, startUnit, end, endUnit, offset: number, line: string) => {
          const unit = /^w/i.test(endUnit) ? 'w' : endUnit
          const [low, high] = [Number(start), Number(end)].sort((a, b) => a - b) as [number, number]
          // "Set 2 - 90%" and "Block 30 - 90%" are a name and a target, not a range.
          const isRamp = /\bramp\s+$/i.test(line.slice(0, offset))
          const isName =
            (low < 20 && !isRamp) ||
            (!startUnit &&
              /\s[-–]\s/.test(token) &&
              high > low * 2 &&
              NAME_BEFORE_NUMBER.test(line.slice(0, offset)))
          if (isName || (startUnit && startUnit[0].toLowerCase() !== unit[0].toLowerCase())) {
            return token
          }
          return `${start}-${end}${unit}`
        }
      )
      // The first one is the target. Any other, such as "6.5% grade", is part of the name.
      .replace(
        /(?<![\d.])(\d+(?:\.\d+)?)(?:(\s*[-–]\s*)(\d+(?:\.\d+)?))?(\s*)(%|(?:w(?:atts?)?|bpm|rpm)(?![a-z/]))/gi,
        (token, start, dash, end, space, unit, offset: number, line: string) => {
          const kind = unit[0].toLowerCase()
          if (
            kind === '%' &&
            !end &&
            Number(start) === 0 &&
            /^\s*(incline|inclination|grade|gradient)\b/i.test(line.slice(offset + token.length))
          ) {
            return protectNameTargets(token, false)
          }
          if (seen.has(kind)) return token
          // "6.5 %" is a grade, and so is "6.5%" with a "90%" on the line, which goes before "80 %".
          const isGrade = kind === '%' && Number(end ?? start) < 20 && start !== '0'
          const hasOther = kind === '%' && /(?:[2-9]\d|\d{3})(?:\.\d+)?%/.test(line)
          // The watts of "90% (225 W)" explain the target.
          const isExplanation =
            kind === 'w' && space && /(?:[2-9]\d|\d{3})\s*%/.test(line.slice(0, offset))
          if (isExplanation || (space ? isGrade || hasOther : isGrade && hasOther)) {
            return protectNameTargets(token, false)
          }
          seen.add(kind)
          const numbers = dash
            ? `${Math.round(Number(start))}${dash}${Math.round(Number(end))}`
            : Math.round(Number(start))
          return `${numbers}${kind === 'w' ? 'w' : unit.toLowerCase()}`
        }
      )
      .replace(/(?<![\d.:])(\d+\.\d+)([hms])(?![\w/])/gi, (token, number, unit) => {
        const value = Number(number)
        const key = unit.toLowerCase()
        // Metres, not minutes: half a pool of 25 m, or an amount too long for a time.
        if (key === 'm' && (value >= 100 || (isSwim && (value >= 25 || value === 12.5)))) {
          return `${number}mtr`
        }
        return `${Math.round(value * { h: 3600, m: 60, s: 1 }[key as 'h' | 'm' | 's'])}s`
      })
  )
}

const TARGET_FIELDS = ['power', 'heartRate', 'pace', 'rpe'] as const

/** Whether a step has every target that the other one has. */
const hasTargetsOf = (step: ParsedWorkoutStep, other: ParsedWorkoutStep) =>
  TARGET_FIELDS.every(
    (field) => other[field] === undefined || isDeepStrictEqual(step[field], other[field])
  )

const hasTargets = (step: ParsedWorkoutStep) =>
  Boolean(step.power || step.heartRate || step.pace || step.rpe)

const isSwimType = (workoutType?: string | null) =>
  String(workoutType || '')
    .toLowerCase()
    .includes('swim')

export const WorkoutParser = {
  /**
   * The numbers, from 1, of the lines that look like an interval but give no step with a length.
   * `knownText` is free text that was there before, which stays free text whatever it looks like.
   * With `savesFreeText`, so does a line that takes the place of a known one.
   */
  findUnreadIntervalLines(
    text: string,
    options?: { workoutType?: string | null; knownText?: string | null; savesFreeText?: boolean }
  ): number[] {
    const known = new Set((options?.knownText || '').split('\n').map((line) => line.trim()))
    const lines = text.split('\n')
    const current = new Set(lines.map((line) => line.trim()))
    let replaceable = options?.savesFreeText
      ? [...known].filter(
          (line) => !line.startsWith('-') && !current.has(line) && looksLikeInterval(line)
        ).length
      : 0
    let isPreamble = true
    const isSwim = isSwimType(options?.workoutType)
    return lines.flatMap((line, index) => {
      const trimmed = line.trim()
      if (!trimmed || SECTION_HEADER.test(trimmed)) return []
      if (REPEAT_LINE.test(trimmed)) {
        isPreamble = false
        return []
      }
      if (trimmed.startsWith('-')) {
        isPreamble = false
        const stepText = replaceProtected(trimmed.substring(1).trim(), 'x', isSwim)
        const stepLine = this.parseStepOrSet(stepText, 'Active', options)
        const { steps } = stepLine
        const hasLength = Boolean(steps[0]!.durationSeconds || steps[0]!.distance)
        const isUnread =
          isUnclearLine(stepText, stepLine, isSwim) || steps.some((step) => hasUnreadTarget(step))
        if (hasLength && isUnread) {
          return [index + 1]
        }
        if (hasLength) return []
        // "8x 100 on 2:00" lacks the unit.
        const isBareSet = isSwim && SET_PREFIX.test(stepText) && SENDOFF.test(stepText)
        if (isBareSet) return [index + 1]
      } else if (isPreamble && known.has(trimmed)) return []
      if (!looksLikeInterval(trimmed)) return []
      return isPreamble && replaceable-- > 0 ? [] : [index + 1]
    })
  },

  parseIntervalsICU(text: string, options?: { workoutType?: string | null }): ParsedWorkoutStep[] {
    const lines = text.split('\n')
    const rootSteps: ParsedWorkoutStep[] = []
    // `reps` counts how often the steps of a level are done, all repeats around them included.
    const stack: { steps: ParsedWorkoutStep[]; indent: number; reps: number }[] = [
      { steps: rootSteps, indent: -1, reps: 1 }
    ]

    let currentType: 'Warmup' | 'Active' | 'Rest' | 'Cooldown' = 'Active'
    let inlineRest: ParsedWorkoutStep | undefined

    for (const line of lines) {
      const trimmedLine = line.trim()
      if (!trimmedLine) continue

      // Skip CoachWatts signature
      if (trimmedLine === '[CoachWatts]') continue

      // Detect Section Headers
      if (/^Warmup$/i.test(trimmedLine)) {
        currentType = 'Warmup'
        continue
      }
      if (/^Cooldown$/i.test(trimmedLine)) {
        currentType = 'Cooldown'
        continue
      }
      if (/^(Main Set|Intervls|Workout)$/i.test(trimmedLine)) {
        currentType = 'Active'
        continue
      }

      // Detect Indentation
      const indentMatch = line.match(/^(\s*)/)
      const indent = indentMatch ? indentMatch[1]?.length || 0 : 0

      // Pop from stack if indent decreased
      while (stack.length > 1 && indent <= (stack[stack.length - 1]?.indent ?? -1)) {
        stack.pop()
      }

      const currentStackItem = stack[stack.length - 1]
      if (!currentStackItem) continue
      const currentContainer = currentStackItem.steps

      // Detect Repeats: "4x", "4 x" or "- 4x"
      const repeatMatch = trimmedLine.match(/^(?:-\s*)?(\d+)\s*x$/i)
      if (repeatMatch) {
        const reps = parseInt(repeatMatch[1] || '1', 10)
        const newGroup: ParsedWorkoutStep = {
          type: 'Active',
          reps,
          steps: []
        }
        currentContainer.push(newGroup)
        stack.push({ steps: newGroup.steps!, indent, reps: currentStackItem.reps * reps })
        continue
      }

      // Detect Step: starts with "-"
      if (trimmedLine.startsWith('-')) {
        const stepText = trimmedLine.substring(1).trim()
        const { steps, reps } = this.parseStepOrSet(stepText, currentType, {
          ...options,
          reps: currentStackItem.reps
        })
        // The rest that a name repeats, as in "100m Free rest 0:20", has a line of its own already.
        // One of the two may leave out the target, but two different targets are two rests.
        const [step] = steps
        const isSameRest =
          inlineRest &&
          currentContainer.at(-1) === inlineRest &&
          steps.length === 1 &&
          step!.type === 'Rest' &&
          !step!.distance &&
          Boolean(step!.durationSeconds) &&
          step!.durationSeconds === inlineRest.durationSeconds &&
          (hasTargetsOf(step!, inlineRest) || hasTargetsOf(inlineRest, step!))
        if (isSameRest) {
          currentContainer[currentContainer.length - 1] = { ...inlineRest, ...step! }
          inlineRest = undefined
          continue
        }
        inlineRest = steps[1]
        if (reps) {
          currentContainer.push({ type: 'Active', reps, steps })
          stack.push({ steps, indent, reps: currentStackItem.reps * reps })
        } else {
          currentContainer.push(...steps)
        }
      }
    }

    return rootSteps
  },

  /**
   * A line with a step, and the rest behind it, or with a set such as "8x 100m on 2:00". The rest
   * can have a target of its own: "4x 400m 4:00/km recovery 200m at 6:00/km".
   */
  parseStepOrSet(
    text: string,
    defaultType: 'Warmup' | 'Active' | 'Rest' | 'Cooldown',
    options?: { workoutType?: string | null; reps?: number }
  ): StepLine {
    const isSwim = isSwimType(options?.workoutType)
    const set = text.match(SET_PREFIX)
    const reps = set ? Number(set[1]) : undefined
    const lineOptions = { ...options, reps: (options?.reps || 1) * (reps || 1) }
    const read = (part: string) => this.parseStepLine(part, defaultType, lineOptions)
    const hasLength = (step: ParsedWorkoutStep) => Boolean(step.durationSeconds || step.distance)
    let work = set ? text.slice(set[0].length) : text
    let written = work

    let sendoff = 0
    if (isSwim) {
      const matches = [...work.matchAll(new RegExp(SENDOFF, 'gi'))]
      // Outside a set the words can be part of a name, unless they are the end of the line, or
      // follow the length and only targets come behind them, or any words in a repeat.
      const match = set
        ? matches[0]
        : matches.findLast(({ index, 0: words }) => {
            if (!index) return false
            const behind = withoutRests(work.slice(index + words.length)).replace(/^\s*\)/, '')
            if (!behind.trim()) return true
            if (!hasLength(read(work.slice(0, index)))) return false
            const isRepeated = (options?.reps || 1) > 1 && !/^\s*(?:pace|off)\b/i.test(behind)
            return isRepeated || !hasWords(withoutTargets(behind))
          })
      const end = match ? match.index + match[0].length : 0
      if (match) {
        sendoff = clockSeconds((match[1] || match[2])!)
        written = work.replace(match[0], () => ' | ')
        work = `${work.slice(0, match.index)} ${work.slice(end)}`.trim()
      }
    }

    let step: ParsedWorkoutStep | undefined
    let rest: ParsedWorkoutStep | undefined
    let restText: string | undefined
    for (const match of work.matchAll(REST_PART)) {
      const { start: clauseStart, length, cues, isInBrackets, ...clause } = restClause(work, match)
      let start = clauseStart
      let before = work.slice(0, start).trim()
      let first = read(before)
      const words = work.slice(match.index + match[0].length)
      // "4x 5m recovery jog" repeats the jog itself, where nothing else has a length.
      const isNamedRecovery =
        set && !before && /recover\w*$/i.test(match[0]) && /^\s+\p{L}/u.test(words)
      if (isNamedRecovery && !hasLength(read(words))) continue
      if (!hasLength(first)) {
        // "4x recovery jog 200m" is the name of what is repeated.
        if (!set || (cues.length && !isInBrackets)) continue
      } else if (!set && !isSwim && !isInBrackets && match[3]) {
        if (SPLIT_TIME.test(`${before} ${length}`)) continue
      }

      // Brackets hold everything that belongs to the rest. Without them, a target or cue behind it
      // is the rest's when the work has one already, or when it is that of a recovery.
      let { own, other } = clause
      if (!before && !isInBrackets) {
        // "4x rest 90s easy 400m hard": the work follows the rest and its cue.
        const cueEnd = own.match(new RegExp(String.raw`^${REST_CUES}+`, 'i'))?.[0].length ?? 0
        if (cueEnd && hasLength(read(own.slice(cueEnd)))) {
          other = `${own.slice(cueEnd)} ${other}`
          own = own.slice(0, cueEnd)
        }
      }
      // "8m easy 95% recovery 2m": the cue is the recovery's, also in front of a hard target.
      const hardEnd = hasHardTarget(before) ? (before.match(TARGET_AT_END)?.[0] ?? '') : ''
      const leading =
        /^\s*(?!and|with|w\b)[\w]/i.test(match[0]) && /recover/i.test(match[0])
          ? before.slice(0, before.length - hardEnd.length).match(CUE_BEFORE_CLAUSE)
          : null
      if (leading && (hardEnd || hasHardTarget(before) || targetsOf(own).length)) {
        const withoutCue = before.slice(0, leading.index) + hardEnd
        if (hasLength(read(withoutCue))) {
          before = withoutCue
          first = read(before)
          start = work.lastIndexOf(leading[0].trim(), start)
          cues.push(leading[0].trim())
        }
      }
      const steady = targetsOf(own).filter((target) => !isRpm(target))
      let keepsCue = false
      if (
        before &&
        !isInBrackets &&
        !hasTargets(first) &&
        !/^\s*\(/.test(own) &&
        steady.length &&
        steady.every((target) => HARD_TARGET.test(target))
      ) {
        // The recovery keeps its cue, on either side of the target, and the work gets the rest.
        const lead = own.match(CUES_AHEAD)?.[0] ?? ''
        const left = own.slice(lead.length)
        const hard = left.match(TARGETS_AHEAD)?.[0] ?? ''
        const tail = left.slice(hard.length)
        const trail = tail.match(CUES_AHEAD)?.[0] ?? ''
        const target = hard.replace(/^[\s,;]*(?:(?:at\b|@)\s*)?/i, '')
        other = `${target} ${tail.slice(trail.length).replace(/^[\s,;]+/, '')} ${other}`
        own = `${lead}${trail}`
        keepsCue = Boolean(own.trim())
      }
      const cue = cueText(own)
      const targets = targetsOf(own)
      const ownsTarget = targets.some((target) => !isRpm(target))
      const isOwn =
        isInBrackets ||
        keepsCue ||
        RECOVERY_CUE.test(cue) ||
        (targets.length > 0 &&
          (cues.some((words) => MOVING_CUE_IN_CLAUSE.test(words)) ||
            MOVING_CUE.test(cueText(withoutTargets(own))))) ||
        (ownsTarget && first.type !== 'Rest' && read(`1m ${cue}`).type === 'Rest') ||
        (hasTargets(first) &&
          !/^\s*\(/.test(own) &&
          (ownsTarget || (!isSwim && (!targets.length || Boolean(first.cadence)))))
      if (!isOwn) {
        other = `${own} ${other}`
        own = ''
      }

      const workText = [before, other.replace(/^[\s)]+/, '')].join(' ').trim()
      const workStep = read(workText)
      const restCue = [...cues, ...(own ? [cue.replace(/(?:\bat|@)\s+(?=\d)/gi, '')] : [])]
        .filter(Boolean)
        .join(' ')
      const pause = this.parseStepLine(
        `${length.includes(':') ? `${clockSeconds(length)}s` : length} ${restCue}`.trim(),
        'Rest',
        { ...lineOptions, hasMeters: !isSwim && Boolean(workStep.distance) }
      )
      for (const part of [work.slice(start, match.index + match[0].length).trim(), own.trim()]) {
        if (part) written = written.replace(part, () => ' | ')
      }
      restText = `${length} | ${restCue}`
      if (!hasLength(workStep) || !hasLength(pause)) break
      step = workStep
      // In a line of its own, a name such as "walk" would not tell that this is a rest.
      const name = pause.name && !RECOVERY_LABEL.test(pause.name) && `Recovery ${pause.name}`
      rest = { ...pause, type: 'Rest', name: name || pause.name || 'Rest' }
      break
    }

    if (!step && (set || sendoff)) {
      const plain = read(work)
      // Without a length of its own, "Easy 20s rest" or "3x drill" is a plain step with that name.
      if (!restText && hasLength(plain)) step = plain
    }
    if (!step) {
      return {
        steps: [this.parseStepLine(text, defaultType, options)],
        work: written,
        ...(restText && { rest: restText })
      }
    }
    if (sendoff) step.sendoffSeconds = sendoff
    // A distance on a send-off is swum, however easy: the rest is what is left at the wall.
    if (sendoff && step.distance && step.type === 'Rest') {
      step.type = defaultType
      if (step.name === 'Rest') step.name = undefined
    }
    return {
      steps: rest ? [step, rest] : [step],
      ...(reps ? { reps } : {}),
      work: written,
      ...(restText && { rest: restText })
    }
  },

  parseStepLine(
    text: string,
    defaultType: 'Warmup' | 'Active' | 'Rest' | 'Cooldown',
    /** With `hasMeters`, "200m" is a distance also where the line itself does not tell. */
    options?: { workoutType?: string | null; reps?: number; hasMeters?: boolean }
  ): ParsedWorkoutStep {
    const isSwim = isSwimType(options?.workoutType)
    const fields: Pick<ParsedWorkoutStep, 'stroke' | 'equipment'> = {}
    if (isSwim) {
      text = text.replace(SWIM_FIELD, (_, field: string, value: string) => {
        const words = value
          .split(',')
          .map((word) => word.trim())
          .filter(Boolean)
        if (field.toLowerCase() === 'equipment') fields.equipment = words
        else if (words.length) fields.stroke = words.join(', ')
        return ''
      })
    }
    const sport = normalizeWorkoutSport(options?.workoutType)
    const isRun = sport === 'run'
    const isRide = sport === 'ride' || !options?.workoutType
    text = text.replace(LABELS_IN_FRONT, (shares) =>
      shares.replace(new RegExp(LABEL_IN_FRONT, 'gi'), '$2 $1')
    )
    const labelledShares = [...text.matchAll(LABELLED_SHARE)]
    text = normalizeNumbers(text, isSwim, isRide)
    const originalText = text
    const step: ParsedWorkoutStep = {
      type: defaultType,
      name: '',
      ...fields
    }

    // 1. Extract Cadence: "90rpm"
    const rpmMatch = text.match(
      /(?<![\w.])(?:(?<!\b(?:rpe|z|zone)\s*)([2-9]\d|[1-9]\d{2})\s*[-–]\s*)?(\d+)\s*rpm/i
    )
    if (rpmMatch) {
      const start = Number(rpmMatch[1] ?? rpmMatch[2])
      const end = Number(rpmMatch[2])
      step.cadence = Math.round((start + end) / 2)
      if (rpmMatch[1]) step.cadenceRange = { start, end }
      text = text
        .replace(rpmMatch[0], '')
        .replace(/\s*[-–]\s*$/, '')
        .trim()
    }

    const rpeMatch = isSwim ? text.match(/\bRPE\s+(10|[1-9](?:\.\d+)?)(?![\w.-])/i) : null
    if (rpeMatch) {
      step.rpe = Number(rpeMatch[1])
      // Behind a pace, the effort is only a cue.
      if (!/\d:\d{2}|\bpace\b/i.test(text.slice(0, rpeMatch.index))) step.primaryTarget = 'rpe'
      text = text.replace(rpeMatch[0], '').trim()
    }

    // Zone targets and m/s paces are read first: "4.20 m/s" is not a distance, and the
    // "HR"/"Pace" behind a zone must not label a percentage elsewhere on the line.
    const speedMatch = text.match(
      /(?:ramp\s+)?(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*m\/s\b(?:\s+pace\b)?/i
    )
    if (speedMatch) {
      const start = Number(speedMatch[1])
      const isRamp = /^ramp\b/i.test(speedMatch[0])
      step.pace = speedMatch[2]
        ? {
            range: { start, end: Number(speedMatch[2]) },
            ...(isRamp && { ramp: true }),
            units: 'm/s'
          }
        : { value: start, units: 'm/s' }
      text = text.replace(speedMatch[0], '').trim()
    }

    // A swim split, "1:40/100m" or "1:40-1:50 /100yd", before its "100m" reads as an amount
    const splitMatch = isSwim ? text.match(TIMED_PACE) : null
    const splitPace = splitMatch && timedPace(splitMatch)
    if (splitPace) {
      step.pace = splitPace
      text = text
        .replace(splitMatch[0], ` ${withoutPace(splitMatch, splitPace)}`)
        .replace(/\s{2,}/g, ' ')
        .trim()
    }

    // Zones are targets where the serializer writes targets: behind the duration or
    // distance, or else at the end of the line. Anywhere else they are part of the name.
    const amount = text.match(LENGTH)
    const split = amount
      ? amount.index! + amount[0].length
      : text.search(/(?:(?<![\w-])Z[1-9](?:-Z?[1-9])?(?:\s+(?:HR|Pace))?\s*)+$/i)
    if (split >= 0) {
      const zoneTarget = (match: RegExpMatchArray, units: string) =>
        match[2]
          ? { range: { start: Number(match[1]), end: Number(match[2]) }, units }
          : { value: Number(match[1]), units }
      let targets = text.slice(split)

      for (const match of targets.matchAll(/(?<![\w-])Z([1-9])(?:-Z?([1-9]))?\s+(HR|Pace)\b/gi)) {
        if (match[3]!.toLowerCase() === 'hr') step.heartRate = zoneTarget(match, 'hr_zone')
        else step.pace = zoneTarget(match, 'pace_zone')
        targets = targets.replace(match[0], '')
      }

      // "5:00/km" on a run or "2:00/500m" on a rower. A ride has no pace.
      const paceMatch = amount && !isSwim && !isRide && !step.pace && targets.match(TIMED_PACE)
      const pace = paceMatch && timedPace(paceMatch)
      if (pace) {
        step.pace = pace
        targets = targets.replace(paceMatch[0], withoutPace(paceMatch, pace))
      }

      // A bare zone is a power target
      const powerZone = isSwim ? null : targets.match(/(?<![\w-])Z([1-9])(?:-Z?([1-9]))?(?![\w-])/i)
      if (powerZone) {
        step.power = zoneTarget(powerZone, 'power_zone')
        targets = targets.replace(powerZone[0], '')
      }
      text = `${text.slice(0, split)}${targets}`.trim()
    }

    // 2. Swim-specific distance extraction must happen before duration parsing,
    // otherwise bare "200m" is interpreted as 200 minutes.
    if (isSwim) {
      const extractedDistance = extractSwimDistanceFromText(text)
      if (extractedDistance) {
        step.distance = extractedDistance.distance
        text = extractedDistance.strippedText
      }
    }

    // 3. Extract Duration: "10m", "30s", "1h", and compound tokens such as "1h15m"
    const amounts = text.match(TIMES) || []
    const hasPace = Boolean(step.pace) || /%\s*pace\b/i.test(text)
    const isRow = sport === 'other' && /row/i.test(options?.workoutType || '')
    const hasMeters = isRun || isRow || (!isRide && !isSwim && step.pace?.units === 'm/s')
    const metersOf = (token: string) => {
      const amount = options?.hasMeters ? Number(token.match(/^(\d+)m$/i)?.[1]) : 0
      if (amount >= 100) return amount
      return hasMeters ? runMeters(token, hasPace, options?.reps) : null
    }
    const intervalsDurationMatch = amounts.filter((token) => metersOf(token) === null)
    // Next to a duration, a distance such as "10m with 100m strides" is part of the name.
    const meters = amounts.find((token) => metersOf(token) !== null)
    if (meters && !intervalsDurationMatch.length && !step.distance) {
      step.distance = metersOf(meters)!
      text = text.replace(meters, '').trim()
    }
    if (intervalsDurationMatch.length) {
      let totalSeconds = 0
      intervalsDurationMatch.forEach((match) => {
        for (const [, amount, unit] of match.matchAll(/(\d+)([hms])/gi)) {
          const val = parseInt(amount || '0', 10)
          if (unit?.toLowerCase() === 'h') totalSeconds += val * 3600
          else if (unit?.toLowerCase() === 'm') totalSeconds += val * 60
          else totalSeconds += val
        }
        text = text.replace(match, '').trim()
      })
      step.durationSeconds = totalSeconds
    }

    // 4. Extract Distance: "1000m", "1.5km", "400mtr"
    if (!step.distance && !(meters && step.durationSeconds)) {
      const distanceMatch = text.match(DISTANCE)
      if (distanceMatch) {
        const val = parseFloat(distanceMatch[1] || '0')
        const unit = (distanceMatch[3] || 'm').toLowerCase()
        const perUnit =
          unit === 'km' ? 1000 : unit.startsWith('mi') ? 1609.344 : unit[0] === 'y' ? 0.9144 : 1
        // Typed metres keep their centimetres, as in "402.34mtr" for a quarter mile.
        step.distance = perUnit === 1 ? Math.round(val * 100) / 100 : Math.round(val * perUnit)
        text = text.replace(distanceMatch[0] || '', '').trim()
      }
    }

    // 5. Extract Intensity (Power/HR/Pace)
    // Percentage: "50%", "ramp 50-70%", "50-70%"
    // The label behind the percentage decides; other words on the line are only a fallback.
    const percentLabel = (match: RegExpMatchArray) => {
      const behind = text.slice(match.index! + match[0].length).match(/^\s*(ftp|lthr|hr|pace)\b/i)
      // The label of another percentage, as in "80% 90% LTHR", is not one for this.
      const label = behind?.[1] || text.match(/(?<!\d-?%\s*)\b(lthr|hr|pace)\b(?!-)/i)?.[1]
      return label?.toLowerCase()
    }
    let rampMatch = text.match(/(?:\bramp\s+)?(\d+)-(\d+)%/i)
    // In "80% 75-85% HR" the range says what it is of, and the share in front is the first target.
    const first = text.match(/(?<![\d.-])(0|[2-9]\d|\d{3})%(?!\s*(?:ftp|lthr|hr|pace)\b)/i)
    if (
      rampMatch &&
      first &&
      first.index! < rampMatch.index! &&
      /^\s*(lthr|hr|pace)\b/i.test(text.slice(rampMatch.index! + rampMatch[0].length))
    ) {
      rampMatch = null
    }
    if (rampMatch) {
      const start = parseInt(rampMatch[1] || '0', 10) / 100
      const end = parseInt(rampMatch[2] || '0', 10) / 100
      const isRamp = /^ramp\b/i.test(rampMatch[0] || '')
      const label = percentLabel(rampMatch)
      // Assume power by default. "HR" is a share of the maximum heart rate.
      if (label === 'lthr' || label === 'hr') {
        const units = label === 'hr' ? 'HR' : 'LTHR'
        step.heartRate = { range: { start, end }, ramp: isRamp, units }
      } else if (label === 'pace') {
        step.pace = { range: { start, end }, ramp: isRamp, units: 'Pace' }
      } else {
        // Readers take a share above 3 for a whole percentage. Keep both ends on one scale.
        const range =
          Math.max(start, end) > 3
            ? { start: Number(rampMatch[1]), end: Number(rampMatch[2]) }
            : { start, end }
        step.power = { range, ramp: isRamp, units: '%' }
      }
      text = text.replace(rampMatch[0] || '', '').trim()
    } else {
      const pctMatch = /\bramp\s+\d+%[^%]*$/i.test(originalText)
        ? text.match(/(?:\bramp\s+)?(\d+)%/i)
        : text.match(/(\d+)%/)
      if (pctMatch) {
        const value = parseInt(pctMatch[1] || '0', 10) / 100
        const label = percentLabel(pctMatch)
        if (label === 'lthr' || label === 'hr') {
          step.heartRate = { value, units: label === 'hr' ? 'HR' : 'LTHR' }
        } else if (label === 'pace') {
          step.pace = { value, units: 'Pace' }
        } else {
          step.power = { value: value > 3 ? Number(pctMatch[1]) : value, units: '%' }
        }
        text = text.replace(pctMatch[0] || '', '').trim()
      }
    }

    // Absolute values: "200w", "200-220w", "150bpm"
    const wattRangeMatch = text.match(/(ramp\s+)?(\d+)\s*-\s*(\d+)\s*w\b(?!\s*\/\s*kg)/i)
    const wattMatch = wattRangeMatch ? null : text.match(/(?<![\d.])(\d+)w(?!\s*\/\s*kg)/i)
    if (wattRangeMatch) {
      step.power = {
        range: {
          start: parseInt(wattRangeMatch[2] || '0', 10),
          end: parseInt(wattRangeMatch[3] || '0', 10)
        },
        ramp: Boolean(wattRangeMatch[1]),
        units: 'w'
      }
      text = text.replace(wattRangeMatch[0], '').trim()
    } else if (wattMatch) {
      step.power = { value: parseInt(wattMatch[1] || '0', 10), units: 'w' }
      text = text.replace(wattMatch[0] || '', '').trim()
    }
    const bpmRangeMatch = text.match(/(?:ramp\s+)?(\d+)\s*-\s*(\d+)\s*bpm/i)
    const bpmMatch = bpmRangeMatch ? null : text.match(/(\d+)bpm/i)
    if (bpmRangeMatch) {
      step.heartRate = {
        range: { start: Number(bpmRangeMatch[1]), end: Number(bpmRangeMatch[2]) },
        ...(/^ramp\b/i.test(bpmRangeMatch[0]) && { ramp: true }),
        units: 'bpm'
      }
      text = text.replace(bpmRangeMatch[0], '').trim()
    } else if (bpmMatch) {
      step.heartRate = { value: parseInt(bpmMatch[1] || '0', 10), units: 'bpm' }
      text = text.replace(bpmMatch[0] || '', '').trim()
    }

    // A second target of another kind, as in "80% FTP 90% HR" or "70% LTHR 80% Pace"
    for (const [, ramp, from, to, label] of labelledShares) {
      const kind = label!.toLowerCase()
      const field = kind === 'ftp' ? 'power' : kind === 'pace' ? 'pace' : 'heartRate'
      const written = [from!, to ?? from!].map((value) => value.replace(',', '.'))
      const [start, end] = written.map((value) => Math.round(Number(value)) / 100) as [
        number,
        number
      ]
      // A small share is the grade of a climb or the like.
      if (step[field] || start < 0.2) continue
      const units = kind === 'ftp' ? '%' : kind === 'pace' ? 'Pace' : kind === 'hr' ? 'HR' : 'LTHR'
      step[field] = to
        ? { range: { start, end }, ramp: Boolean(ramp), units }
        : { value: start, units }
      // It was kept in the name, as only the first percentage is read above. Decimals are too.
      const share = (to ? written : written.slice(0, 1)).map(
        (value) => `(?:${value.replace('.', String.raw`\.`)}|${Math.round(Number(value))})`
      )
      text = text.replace(
        new RegExp(
          String.raw`(?:ramp\s+)?(?<![\d.])${share.join(String.raw`-?\s*%?\s*[-–]\s*`)}-?\s*%`,
          'i'
        ),
        ''
      )
    }

    if (!step.power && (step.heartRate || step.pace) && /(?:^|\s)0%(?=\s|$)/.test(text)) {
      step.power = { value: 0, units: '%' }
      text = text.replace(/(?:^|\s)0%(?=\s|$)/, ' ').trim()
    }

    const effortMatch = isSwim ? null : text.match(/\bRPE\s+(10|[1-9](?:\.\d+)?)(?![\w.]|\s*[-–])/i)
    if (effortMatch) {
      step.rpe = Number(effortMatch[1])
      if (!step.power && !step.heartRate && !step.pace) step.primaryTarget = 'rpe'
      else step.rpeCue = true
      text = text.replace(effortMatch[0], '').trim()
    }

    // Remove metric labels left behind after intensity extraction so they do not
    // pollute the user-facing step name during round-trip sync.
    text = text
      .replace(/\bLTHR\b(?!-)/gi, '')
      .replace(/\bHR\b(?!-)/gi, '')
      .replace(/\bPACE\b(?!-)/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim()

    if (step.heartRate) delete step.primaryTarget

    // 6. Cleanup Name
    // Remove redundant type names
    if (text.toLowerCase().startsWith('rest')) {
      step.type = 'Rest'
      text = text.replace(/^rest/i, '').trim()
    }
    if (text.toLowerCase().startsWith('warmup')) {
      step.type = 'Warmup'
      text = text.replace(/^warmup/i, '').trim()
    }
    if (text.toLowerCase().startsWith('cooldown')) {
      step.type = 'Cooldown'
      text = text.replace(/^cooldown/i, '').trim()
    }

    if (step.type === defaultType && defaultType === 'Active') {
      const normalizedOriginal = originalText.trim().toLowerCase()
      const normalizedName = text.toLowerCase()
      // A speed is no share of the threshold, so it does not tell an easy step.
      const pace = step.pace?.units === 'm/s' ? undefined : step.pace
      const targetValue =
        (step.power?.value === 0 && step.heartRate ? undefined : step.power?.value) ??
        (step.power?.range
          ? (step.power.range.start + step.power.range.end) / 2
          : (step.heartRate?.value ??
            (step.heartRate?.range
              ? (step.heartRate.range.start + step.heartRate.range.end) / 2
              : (pace?.value ?? (pace?.range ? (pace.range.start + pace.range.end) / 2 : null)))))
      const hasRecoveryLabel = RECOVERY_LABELS.some(
        (label) =>
          normalizedName === label ||
          normalizedName.startsWith(`${label} `) ||
          normalizedOriginal.startsWith(`${label} `) ||
          normalizedOriginal === label
      )

      if (
        hasRecoveryLabel ||
        (typeof targetValue === 'number' && targetValue > 0 && targetValue < 0.6)
      ) {
        step.type = 'Rest'
      }
    }

    // Without a word about it, the range of a warm-up or cool-down would be saved as a ramp.
    if (['Warmup', 'Cooldown'].includes(step.type) && step.pace?.units === 'm/s') {
      if (step.pace.range) step.pace.ramp ??= false
    }

    step.name = replaceProtected(text.trim(), '$1', isSwim) || undefined
    if (step.type === 'Rest' && !step.name) step.name = 'Rest'

    return step
  },

  toIntervalsICU(steps: ParsedWorkoutStep[], indent = 0): string {
    let text = ''
    const padding = '  '.repeat(indent)

    for (const step of steps) {
      if (step.reps && step.reps > 1) {
        text += `${padding}${step.reps}x\n`
        if (step.steps) {
          text += this.toIntervalsICU(step.steps, indent + 1)
        }
        continue
      }

      let line = `${padding}- `

      if (step.name && step.name !== step.type) {
        line += `${step.name} `
      } else if (step.type && step.type !== 'Active') {
        line += `${step.type} `
      }

      if (step.durationSeconds) {
        const h = Math.floor(step.durationSeconds / 3600)
        const m = Math.floor((step.durationSeconds % 3600) / 60)
        const s = step.durationSeconds % 60
        if (h > 0) line += `${h}h`
        if (m > 0) line += `${m}m`
        if (s > 0) line += `${s}s`
        line += ' '
      } else if (step.distance) {
        if (step.distance >= 1000) line += `${step.distance / 1000}km `
        else line += `${step.distance}m `
      }

      if (step.power) {
        if (step.power.range && step.power.units === 'w') {
          line += `${step.power.ramp ? 'ramp ' : ''}${step.power.range.start}-${step.power.range.end}w `
        } else if (step.power.range) {
          line += `${step.power.ramp ? 'ramp ' : ''}${Math.round(step.power.range.start * 100)}-${Math.round(step.power.range.end * 100)}% `
        } else if (step.power.value) {
          if (step.power.units === 'w') line += `${step.power.value}w `
          else line += `${Math.round(step.power.value * 100)}% `
        }
      }

      if (step.heartRate) {
        if (step.heartRate.range) {
          line += `${Math.round(step.heartRate.range.start * 100)}-${Math.round(step.heartRate.range.end * 100)}%lthr `
        } else if (step.heartRate.value) {
          if (step.heartRate.units === 'bpm') line += `${step.heartRate.value}bpm `
          else line += `${Math.round(step.heartRate.value * 100)}%lthr `
        }
      }

      if (step.pace) {
        if (step.pace.range) {
          line += `${Math.round(step.pace.range.start * 100)}-${Math.round(step.pace.range.end * 100)}%pace `
        } else if (step.pace.value) {
          line += `${Math.round(step.pace.value * 100)}%pace `
        }
      }

      if (step.cadence) {
        line += `${step.cadence}rpm `
      }

      text += line.trim() + '\n'
    }

    return text
  }
}
