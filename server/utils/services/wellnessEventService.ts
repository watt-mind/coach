import type { AthleteJourneyEvent, Prisma } from '@prisma/client'
import { journeyEventKind } from '../../../shared/journey-events'
import { calendarNotesBetween, getCalendarNoteDisplayEndDate, isNoteSince } from '../calendar-notes'
import { prisma } from '../db'
import { wellnessRepository } from '../repositories/wellnessRepository'
import {
  formatDateUTC,
  getEndOfLocalDateUTC,
  getStartOfLocalDateUTC,
  getTimestampDateKey,
  getUserTimezone
} from '../date'
import { isInjured } from '../proactive-alerts'
import { namesInjury } from '../injury-notes'
import { isHarmlessNote } from '../wellness-notes'
import { resetAnalysesOfEvents } from '../wellness-analysis-reset'

export interface WellnessEventOverlay {
  id: string
  label: string
  kind: string
  source: 'wellness_tag' | 'calendar_note' | 'journey_event'
  startDate: Date
  endDate: Date
  color: string
  description?: string | null
  /** The athlete's own words say that it is over, slight or no complaint at all. */
  isHarmless?: true
}

type WellnessEntryInput = {
  id: string
  date: Date
  tags?: string | null
  comments?: string | null
  injury?: string | null
}

type CalendarNoteInput = {
  id: string
  title: string
  description?: string | null
  category?: string | null
  startDate: Date
  endDate?: Date | null
  source?: string | null
  rawJson?: unknown
}

const WELLNESS_CATEGORY_LABELS: Record<string, string> = {
  SICK: 'Sick',
  INJURED: 'Injured',
  HOLIDAY: 'Holiday',
  NOTE: 'Note'
}

const ILLNESS = /\b(?:ill|sick)(?:ness(?:es)?)?\b/i

const WELLNESS_EVENT_KEYWORDS = [
  'injur',
  'travel',
  'holiday',
  'vacation',
  'alcohol',
  'stress',
  'migraine',
  'menstrual',
  'recovery'
]

const EVENT_COLORS: Record<string, string> = {
  sick: 'rgba(239, 68, 68, 0.16)',
  injured: 'rgba(249, 115, 22, 0.16)',
  injury: 'rgba(249, 115, 22, 0.16)',
  travel: 'rgba(14, 165, 233, 0.14)',
  holiday: 'rgba(59, 130, 246, 0.12)',
  alcohol: 'rgba(168, 85, 247, 0.14)',
  stress: 'rgba(245, 158, 11, 0.14)',
  migraine: 'rgba(236, 72, 153, 0.14)',
  menstrual: 'rgba(244, 114, 182, 0.14)',
  recovery: 'rgba(16, 185, 129, 0.14)',
  note: 'rgba(148, 163, 184, 0.12)'
}

function startOfUtcDay(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

function titleCaseTag(tag: string) {
  return tag
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function normalizeEventKind(label: string) {
  const value = label.trim().toLowerCase()

  if (ILLNESS.test(value)) return 'sick'
  if (value.includes('injur')) return 'injured'
  if (value.includes('travel')) return 'travel'
  if (value.includes('holiday') || value.includes('vacation')) return 'holiday'
  if (value.includes('alcohol')) return 'alcohol'
  if (value.includes('stress')) return 'stress'
  if (value.includes('migraine')) return 'migraine'
  if (value.includes('menstrual') || value.includes('period')) return 'menstrual'
  if (value.includes('recovery')) return 'recovery'

  return 'note'
}

function eventColorForLabel(label: string) {
  const kind = normalizeEventKind(label)
  return EVENT_COLORS[kind] ?? EVENT_COLORS.note ?? 'rgba(148, 163, 184, 0.12)'
}

function parseWellnessTags(tags: string | null | undefined) {
  if (!tags) return []

  return tags
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
}

/** The tags of a day, and the injury field unless a tag already says the same. */
function wellnessEntryEvents(entry: WellnessEntryInput) {
  const events = parseWellnessTags(entry.tags).map((tag) => ({
    label: titleCaseTag(tag),
    description: entry.comments || null,
    isHarmless: isHarmlessNote(tag)
  }))
  const hasTag = events.some(
    ({ label, isHarmless }) => normalizeEventKind(label) === 'injured' && !isHarmless
  )
  if (!isInjured(entry.injury) || hasTag) return events

  // A grade or a bare status says no more than the label.
  const isStatus = /^\s*(\d+|injur\w*)\s*$/i.test(entry.injury!)
  const comment = entry.comments?.trim()
  // "Mild" with the comment "stress fracture in my shin": the comment is the complaint.
  const isExplained = !!comment && !isStatus && namesInjury(comment)
  const description =
    (isStatus
      ? comment
      : isExplained
        ? `${entry.injury!.trim()}: ${comment}`
        : entry.injury!.trim()) || null
  const isHarmless = !isExplained && isHarmlessNote(entry.injury!)
  return [...events, { label: WELLNESS_CATEGORY_LABELS.INJURED!, description, isHarmless }]
}

function isWellnessCalendarNote(note: CalendarNoteInput) {
  const category = `${note.category || ''}`.toUpperCase()
  const text = `${note.title} ${note.description || ''}`.toLowerCase().replaceAll('_', ' ')

  if (['SICK', 'INJURED', 'HOLIDAY'].includes(category)) return true
  return ILLNESS.test(text) || WELLNESS_EVENT_KEYWORDS.some((keyword) => text.includes(keyword))
}

const MAX_DESCRIPTION = 400

/** Every day can say something else about the same injury. The newest text stays whole. */
function joinDescriptions(first?: string | null, second?: string | null) {
  if (!first || !second || first.includes(second)) return first || second
  const room = Math.max(0, MAX_DESCRIPTION - second.length)
  return first.length > room ? `${first.slice(0, room)}…; ${second}` : `${first}; ${second}`
}

function mergeAdjacentSingleDayEvents(events: WellnessEventOverlay[]) {
  const sorted = [...events].sort((left, right) => {
    return (
      left.label.localeCompare(right.label) || left.startDate.getTime() - right.startDate.getTime()
    )
  })

  const merged: WellnessEventOverlay[] = []

  for (const event of sorted) {
    const previous = merged[merged.length - 1]
    const dayGap = previous
      ? Math.round((event.startDate.getTime() - previous.endDate.getTime()) / 86400000)
      : null

    if (
      previous &&
      previous.source === event.source &&
      previous.label === event.label &&
      previous.isHarmless === event.isHarmless &&
      dayGap !== null &&
      dayGap <= 1
    ) {
      previous.endDate = event.endDate
      previous.description = joinDescriptions(previous.description, event.description)
      continue
    }

    merged.push({ ...event })
  }

  return merged
}

export function buildWellnessEventOverlays(input: {
  wellnessEntries?: WellnessEntryInput[]
  calendarNotes?: CalendarNoteInput[]
}) {
  const overlayEvents: WellnessEventOverlay[] = []

  for (const entry of input.wellnessEntries || []) {
    for (const { label, description, isHarmless } of wellnessEntryEvents(entry)) {
      const id = `wellness:${entry.id}:${label.toLowerCase()}`
      const startDate = startOfUtcDay(entry.date)

      overlayEvents.push({
        id,
        label,
        kind: normalizeEventKind(label),
        source: 'wellness_tag',
        startDate,
        endDate: startDate,
        color: eventColorForLabel(label),
        description,
        ...(isHarmless && { isHarmless })
      })
    }
  }

  for (const note of input.calendarNotes || []) {
    if (!isWellnessCalendarNote(note)) continue

    const category = note.category?.toUpperCase() || 'NOTE'
    const label =
      category === 'NOTE'
        ? note.title.trim() || WELLNESS_CATEGORY_LABELS.NOTE!
        : WELLNESS_CATEGORY_LABELS[category] || titleCaseTag(note.title)
    const startDate = startOfUtcDay(note.startDate)
    const endDate = startOfUtcDay(getCalendarNoteDisplayEndDate(note) || note.startDate)

    overlayEvents.push({
      id: `calendar:${note.id}`,
      label,
      kind: normalizeEventKind(label),
      source: 'calendar_note',
      startDate,
      endDate,
      color: eventColorForLabel(label),
      description: note.description || null
    })
  }

  const mergedDailyEvents = mergeAdjacentSingleDayEvents(
    overlayEvents.filter((event) => event.source === 'wellness_tag')
  )

  const rangedEvents = overlayEvents.filter((event) => event.source === 'calendar_note')

  const deduped = [...mergedDailyEvents, ...rangedEvents].filter((event, index, events) => {
    return (
      index ===
      events.findIndex(
        (candidate) =>
          candidate.label === event.label &&
          candidate.isHarmless === event.isHarmless &&
          candidate.startDate.getTime() === event.startDate.getTime() &&
          candidate.endDate.getTime() === event.endDate.getTime()
      )
    )
  })

  return deduped.sort((left, right) => left.startDate.getTime() - right.startDate.getTime())
}

/** What the athlete logged in the recovery log or in chat, on the day it was in their timezone. */
async function getLoggedEvents(
  userId: string,
  startDate: Date,
  endDate: Date,
  timezone: string
): Promise<WellnessEventOverlay[]> {
  const events = await prisma.athleteJourneyEvent.findMany({
    where: {
      userId,
      timestamp: {
        gte: getStartOfLocalDateUTC(timezone, formatDateUTC(startDate)),
        lte: getEndOfLocalDateUTC(timezone, formatDateUTC(endDate))
      }
    },
    orderBy: { timestamp: 'asc' }
  })

  return events.map((event) => loggedEventOverlay(event, timezone))
}

function loggedEventOverlay(event: AthleteJourneyEvent, timezone: string): WellnessEventOverlay {
  const kind = journeyEventKind(event)
  // Muscle pain can be soreness, while an injury that was logged as such is its own kind.
  const name = kind === 'MUSCLE_PAIN' ? 'Injury or muscle pain' : titleCaseTag(kind)
  const label = `${name}, severity ${event.severity}/10`
  const day = new Date(getTimestampDateKey(event.timestamp, timezone))
  return {
    id: `journey:${event.id}`,
    label,
    kind: normalizeEventKind(name),
    source: 'journey_event',
    startDate: day,
    endDate: day,
    color: eventColorForLabel(name),
    description: event.description
  }
}

/** Every event that is gone or reads differently, as it was and as it is now. */
function changedOverlays(before: WellnessEventOverlay[], after: WellnessEventOverlay[]) {
  const outdated = before.filter(
    (event) => !after.some((other) => JSON.stringify(other) === JSON.stringify(event))
  )
  const ids = new Set(outdated.map(({ id }) => id))
  return [...outdated, ...after.filter(({ id }) => ids.has(id))]
}

/**
 * After calendar notes were changed or deleted: drops the wellness analyses that name them. Pass
 * the notes as they were and, for a change, as they are now.
 */
export async function resetAnalysesOfNotes(
  userId: string,
  before: CalendarNoteInput[],
  after: CalendarNoteInput[] = [],
  db?: Prisma.TransactionClient
) {
  // One by one, as two equal events are listed once
  const overlays = (notes: CalendarNoteInput[]) =>
    notes.flatMap((note) => buildWellnessEventOverlays({ calendarNotes: [note] }))
  await resetAnalysesOfEvents(userId, changedOverlays(overlays(before), overlays(after)), db)
}

/** The same for an event of the recovery log. The change is saved, so a failure is only logged. */
export async function resetAnalysesOfLoggedEvent(
  before: AthleteJourneyEvent,
  after?: AthleteJourneyEvent
) {
  const { userId } = before
  try {
    const timezone = await getUserTimezone(userId)
    await resetAnalysesOfEvents(
      userId,
      changedOverlays(
        [loggedEventOverlay(before, timezone)],
        after ? [loggedEventOverlay(after, timezone)] : []
      )
    )
  } catch (error) {
    console.error('[WellnessEvents] Failed to drop the analyses of a changed event:', error)
  }
}

/** Whether a note or logged event that was read before is gone or reads differently now. */
export function hasOutdatedEvent(read: WellnessEventOverlay[], current: WellnessEventOverlay[]) {
  // The tags of a day are compared with its record
  const others = read.filter(
    (event) =>
      event.source !== 'wellness_tag' &&
      // An equal tag that was imported since takes the place of a note in the list
      !current.some(
        (other) =>
          other.source === 'wellness_tag' &&
          other.label === event.label &&
          other.startDate.getTime() === event.startDate.getTime() &&
          other.endDate.getTime() === event.endDate.getTime()
      )
  )
  return changedOverlays(others, current).length > 0
}

export async function getWellnessEventOverlaysForUser(
  userId: string,
  options: {
    startDate: Date
    endDate: Date
    /** Adds what the athlete logged. The recovery log lists those itself, so it leaves this out. */
    loggedEventsTimezone?: string
  }
) {
  const [wellnessEntries, calendarNotes] = await Promise.all([
    wellnessRepository.getForUser(userId, {
      startDate: options.startDate,
      endDate: options.endDate,
      orderBy: { date: 'asc' },
      select: {
        id: true,
        date: true,
        tags: true,
        comments: true,
        injury: true
      }
    }),
    prisma.calendarNote.findMany({
      where: {
        userId,
        ...calendarNotesBetween(options.startDate, options.endDate)
      },
      orderBy: { startDate: 'asc' },
      select: {
        id: true,
        title: true,
        description: true,
        category: true,
        startDate: true,
        endDate: true,
        source: true,
        rawJson: true
      }
    })
  ])

  const overlays = buildWellnessEventOverlays({
    wellnessEntries,
    calendarNotes: calendarNotes.filter((note) => isNoteSince(note, options.startDate))
  })
  if (!options.loggedEventsTimezone) return overlays

  const logged = await getLoggedEvents(
    userId,
    options.startDate,
    options.endDate,
    options.loggedEventsTimezone
  )
  return [...overlays, ...logged].sort(
    (left, right) => left.startDate.getTime() - right.startDate.getTime()
  )
}

export function formatWellnessEventsForPrompt(
  events: WellnessEventOverlay[],
  _timezone: string,
  heading = 'WELLNESS EVENTS'
) {
  if (events.length === 0) return ''

  const lines = events.map((event) => {
    // Overlay dates are calendar days stored at UTC midnight: no timezone shift.
    const start = formatDateUTC(event.startDate)
    const end = formatDateUTC(event.endDate)
    const range = start === end ? start : `${start} to ${end}`
    const description = event.description ? ` | Context: ${event.description}` : ''
    return `- ${range}: ${event.label}${description}`
  })

  return `
${heading}:
${lines.join('\n')}
`
}

export function getActiveWellnessEventsForDate(events: WellnessEventOverlay[], date: Date) {
  const target = startOfUtcDay(date).getTime()

  return events.filter((event) => {
    return event.startDate.getTime() <= target && event.endDate.getTime() >= target
  })
}
