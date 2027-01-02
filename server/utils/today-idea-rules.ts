import { sportFamily } from '../../shared/sport-family'
import { shareOfThreshold, type WorkoutIdea } from '../../shared/today-ideas'

const MAX_IDEAS = 3
/** Shorter recordings are warm-ups, tests and the like. */
export const MIN_SESSION_SEC = 10 * 60
/** Recordings of the same name count as the same workout within this share of its duration. */
const SAME_DURATION = 0.2
const COUNTED_DAYS = 42
/** Up to this share of the threshold a workout is easy. */
const EASY_INTENSITY = 0.75
const EASY_MAX_SEC = 90 * 60
const HARD_DAY_MIN_TSS = 60

export interface PastSession {
  id: string
  title: string
  type: string
  day: string
  durationSec: number
  tss: number | null
  intensity: number | null
  plan?: {
    id: string
    title: string
    type: string | null
    durationSec: number | null
    tss: number | null
    workIntensity: number | null
  } | null
}

export interface PastIdea extends WorkoutIdea {
  source: 'recent'
  day: string
  times: number
  /** Its steps are those of this planned workout. */
  planId: string | null
}

const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000

const sportKey = (type: string) => sportFamily(type) ?? type.toLowerCase()

/** "Morning Ride", as Strava names it, would be odd for a workout of the evening. */
const withoutTimeOfDay = (title: string) =>
  title.trim().replace(/^(early morning|morning|lunch|afternoon|evening|night)\s+(?=\S)/i, '')

const nameKey = (idea: { title: string; type: string }) =>
  `${withoutTimeOfDay(idea.title).toLowerCase()}|${sportKey(idea.type)}`

/** The different workouts among the recordings, the latest first. */
export function repeatableWorkouts(sessions: PastSession[], today: string): PastIdea[] {
  const found = new Map<string, PastIdea>()
  const latestFirst = [...sessions].sort((a, b) => b.day.localeCompare(a.day))
  for (const session of latestFirst) {
    if (session.durationSec < MIN_SESSION_SEC) continue
    const plan = session.plan?.durationSec ? session.plan : null
    const idea: PastIdea = {
      source: 'recent',
      id: session.id,
      title: plan?.title || withoutTimeOfDay(session.title),
      type: plan?.type || session.type,
      durationSec: plan?.durationSec || Math.round(session.durationSec / 300) * 300,
      tss: plan ? plan.tss : session.tss,
      workIntensity: plan ? plan.workIntensity : session.intensity,
      day: session.day,
      times: 0,
      planId: plan?.id ?? null
    }
    const key = nameKey(idea)
    const known = found.get(key) ?? idea
    found.set(key, known)
    if (!known.planId && idea.planId) {
      // The one with steps is worth more than the latest one
      Object.assign(known, { ...idea, day: known.day, times: known.times })
    }
    const isSame =
      Math.abs(idea.durationSec - known.durationSec) <= known.durationSec * SAME_DURATION
    if (isSame && daysBetween(session.day, today) <= COUNTED_DAYS) known.times++
  }
  return [...found.values()]
}

/** The share of the threshold: stored, or worked out from the load. */
function intensityOf(idea: WorkoutIdea): number | null {
  if (idea.workIntensity) return shareOfThreshold(idea.workIntensity)
  return idea.tss && idea.durationSec ? Math.sqrt(idea.tss / (idea.durationSec / 36)) : null
}

export function isEasy(idea: WorkoutIdea): boolean {
  const intensity = intensityOf(idea)
  return intensity !== null && intensity <= EASY_INTENSITY && idea.durationSec <= EASY_MAX_SEC
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0

/** Whether the day before was clearly harder than this athlete's usual training day. */
export function wasHardDay(sessions: PastSession[], day: string): boolean {
  const loads = new Map<string, number>()
  for (const { day: key, tss } of sessions) loads.set(key, (loads.get(key) ?? 0) + (tss ?? 0))
  const load = loads.get(day) ?? 0
  loads.delete(day)
  const usual = median([...loads.values()].filter((value) => value > 0))
  return load >= Math.max(HARD_DAY_MIN_TSS, usual * 1.25)
}

const STARTERS: Record<string, { type: string; minutes: number }> = {
  Ride: { type: 'Ride', minutes: 45 },
  Run: { type: 'Run', minutes: 30 },
  Swim: { type: 'Swim', minutes: 30 },
  Walk: { type: 'Walk', minutes: 45 }
}

function starter(family: string): WorkoutIdea {
  const { type, minutes } = STARTERS[family] ?? STARTERS.Walk!
  return {
    source: 'starter',
    id: type,
    // The app shows it in the athlete's language
    title: `Easy ${type.toLowerCase()}`,
    type,
    durationSec: minutes * 60,
    tss: null,
    workIntensity: null
  }
}

function mainSport(sessions: PastSession[]): string {
  const counts = new Map<string, number>()
  for (const { type } of sessions) {
    const family = sportFamily(type)
    if (family && STARTERS[family]) counts.set(family, (counts.get(family) ?? 0) + 1)
  }
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] ?? 'Walk'
}

/**
 * At most three workouts for a day without one: the next session of the plan, one from the library
 * and what the athlete does often. Fixed rules, so that it is there at once and the same for an
 * hour later.
 */
export function pickIdeas({
  today,
  next,
  library,
  sessions,
  easyOnly
}: {
  today: string
  next: WorkoutIdea | null
  library: WorkoutIdea[]
  sessions: PastSession[]
  easyOnly: boolean
}): WorkoutIdea[] {
  const sports = new Set(sessions.map(({ type }) => sportKey(type)))
  // Daily walks say nothing about how long this athlete trains
  const trained = sessions.filter(({ type }) => sportKey(type) !== 'Walk')
  const longest = median(trained.map(({ durationSec }) => durationSec)) * 1.5
  const weekday = (day: string) => new Date(day).getUTCDay()
  const rank = (idea: PastIdea) =>
    Math.min(idea.times, 5) * 2 +
    (idea.planId ? 3 : 0) +
    (weekday(idea.day) === weekday(today) ? 1 : 0)

  const past = repeatableWorkouts(sessions, today)
    .filter((idea) => sportKey(idea.type) !== 'Walk' && idea.durationSec <= longest)
    // What was done yesterday is no idea for today, unless it is easy
    .filter((idea) => daysBetween(idea.day, today) > 1 || isEasy(idea))
    .sort((a, b) => rank(b) - rank(a) || b.day.localeCompare(a.day))
  const saved = library.filter((idea) => !sports.size || sports.has(sportKey(idea.type)))

  const ideas: WorkoutIdea[] = []
  const names = new Set<string>()
  const add = (idea: WorkoutIdea | null | undefined) => {
    if (!idea || ideas.length === MAX_IDEAS || names.has(nameKey(idea))) return false
    if (easyOnly && !isEasy(idea)) return false
    names.add(nameKey(idea))
    ideas.push(idea)
    return true
  }
  add(next)
  saved.some(add)
  for (const idea of past) add(idea)
  for (const idea of saved) add(idea)

  if (ideas.length > 0) return ideas
  return sessions.length > 0
    ? [starter(mainSport(trained))]
    : [starter('Ride'), starter('Run'), starter('Walk')]
}
