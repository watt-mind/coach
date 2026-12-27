import { journeyEventKind } from '../../../shared/journey-events'
import { getCalendarNoteDisplayEndDate } from '../calendar-notes'
import { prisma } from '../db'
import { wellnessRepository } from '../repositories/wellnessRepository'
import {
  formatDateUTC,
  getEndOfLocalDateUTC,
  getStartOfLocalDateUTC,
  getTimestampDateKey
} from '../date'
import { isInjured } from '../proactive-alerts'

export interface WellnessEventOverlay {
  id: string
  label: string
  kind: string
  source: 'wellness_tag' | 'calendar_note' | 'journey_event'
  startDate: Date
  endDate: Date
  color: string
  description?: string | null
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

const WELLNESS_EVENT_KEYWORDS = [
  'sick',
  'ill',
  'illness',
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

  if (value.includes('sick') || value.includes('ill')) return 'sick'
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
    description: entry.comments || null
  }))
  const hasTag = events.some(({ label }) => normalizeEventKind(label) === 'injured')
  if (!isInjured(entry.injury) || hasTag) return events

  // A grade or a bare status says no more than the label.
  const isStatus = /^\s*(\d+|injur\w*)\s*$/i.test(entry.injury!)
  const description = (isStatus ? entry.comments : entry.injury!.trim()) || null
  return [...events, { label: WELLNESS_CATEGORY_LABELS.INJURED!, description }]
}

function isWellnessCalendarNote(note: CalendarNoteInput) {
  const category = `${note.category || ''}`.toUpperCase()
  const text = `${note.title} ${note.description || ''}`.toLowerCase()

  if (['SICK', 'INJURED', 'HOLIDAY'].includes(category)) return true
  return WELLNESS_EVENT_KEYWORDS.some((keyword) => text.includes(keyword))
}

function mergeAdjacentSingleDayEvents(events: WellnessEventOverlay[]) {
  const sorted = [...events].sort((left, right) => {
    const startDelta = left.startDate.getTime() - right.startDate.getTime()
    if (startDelta !== 0) return startDelta

    return left.label.localeCompare(right.label)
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
      dayGap !== null &&
      dayGap <= 1
    ) {
      previous.endDate = event.endDate
      previous.description = previous.description || event.description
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
    for (const { label, description } of wellnessEntryEvents(entry)) {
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
        description
      })
    }
  }

  for (const note of input.calendarNotes || []) {
    if (!isWellnessCalendarNote(note)) continue

    const label =
      WELLNESS_CATEGORY_LABELS[`${note.category || ''}`.toUpperCase()] || titleCaseTag(note.title)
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

  return events.map((event) => {
    const kind = journeyEventKind(event)
    // The recovery log stores an injury as muscle pain.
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
  })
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
  const firstDay = startOfUtcDay(options.startDate)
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
        AND: [
          { startDate: { lte: options.endDate } },
          {
            // A note without an end lasts one day.
            OR: [
              { endDate: null, startDate: { gte: firstDay } },
              { endDate: { gte: options.startDate } }
            ]
          }
        ]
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
    // The stored end of an Intervals.icu note can be the day after its last one.
    calendarNotes: calendarNotes.filter((note) => {
      const lastDay = getCalendarNoteDisplayEndDate(note)
      return lastDay ? lastDay >= options.startDate : note.startDate >= firstDay
    })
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
