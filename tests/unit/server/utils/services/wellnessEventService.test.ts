import { describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import {
  buildWellnessEventOverlays,
  formatWellnessEventsForPrompt,
  getActiveWellnessEventsForDate,
  getWellnessEventOverlaysForUser,
  hasOutdatedEvent
} from '../../../../../server/utils/services/wellnessEventService'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { calendarNote: { findMany: vi.fn() }, athleteJourneyEvent: { findMany: vi.fn() } }
}))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: vi.fn(async () => []) }
}))

describe('buildWellnessEventOverlays', () => {
  it('keeps illness and travel continuous across overlapping days and respects a gap', () => {
    const events = buildWellnessEventOverlays({
      wellnessEntries: [
        { id: 'a', date: new Date('2026-12-31'), tags: 'Travel,Sick' },
        { id: 'b', date: new Date('2027-01-01'), tags: 'Travel,Sick' },
        { id: 'c', date: new Date('2027-01-03'), tags: 'Sick' }
      ]
    })
    expect(events.map(({ label, endDate }) => [label, endDate.toISOString().slice(0, 10)])).toEqual(
      [
        ['Sick', '2027-01-01'],
        ['Travel', '2027-01-01'],
        ['Sick', '2027-01-03']
      ]
    )
  })

  it('marks notes that are no complaint, and none of them hides an injury (CW-1635)', () => {
    const marks = (entry: { tags?: string; injury?: string }) =>
      buildWellnessEventOverlays({
        wellnessEntries: [{ id: 'w', date: new Date('2026-02-20'), ...entry }]
      }).map(({ label, isHarmless }) => [label, isHarmless ?? false])
    expect(marks({ injury: 'slight tightness' })).toEqual([['Injured', true]])
    expect(marks({ injury: '4' })).toEqual([['Injured', false]])
    expect(marks({ tags: 'Recovered from illness' })).toEqual([['Recovered From Illness', true]])
    expect(marks({ tags: 'Injury prevention', injury: 'broken wrist' })).toEqual([
      ['Injured', false],
      ['Injury Prevention', true]
    ])
  })

  it('takes the comment next to a bare severity as the complaint (CW-1650)', () => {
    const event = (injury: string, comments: string | null) =>
      buildWellnessEventOverlays({
        wellnessEntries: [{ id: 'w', date: new Date('2026-02-20'), injury, comments }]
      })[0]!
    expect(event('mild', 'stress fracture in my shin')).toMatchObject({
      description: 'mild: stress fracture in my shin'
    })
    expect(event('mild', 'stress fracture in my shin').isHarmless).toBeUndefined()
    expect(event('a bit slight', 'knee pain, had to stop').isHarmless).toBeUndefined()
    expect(event('niggle', 'stress fracture in my shin').isHarmless).toBeUndefined()
    expect(event('slight tightness', 'could not walk after it').isHarmless).toBeUndefined()
    expect(event('moderate', 'torn calf').description).toBe('moderate: torn calf')
    for (const comment of ['Slept well, legs feel good', 'No pain today', 'good', 'none'])
      expect(event('mild', comment).isHarmless, comment).toBe(true)
    expect(event('mild', null).isHarmless).toBe(true)
    expect(event('mild', ' ').isHarmless).toBe(true)
    expect(event('slight tightness', 'Slept well').isHarmless).toBe(true)
  })

  it('does not merge a good day into an injury (CW-1635)', () => {
    const events = buildWellnessEventOverlays({
      wellnessEntries: [
        { id: 'a', date: new Date('2026-02-20'), injury: 'torn calf' },
        { id: 'b', date: new Date('2026-02-21'), injury: 'good' }
      ]
    })
    expect(events.map(({ isHarmless }) => isHarmless ?? false)).toEqual([false, true])
  })

  it('keeps the titles of separate travel and recovery notes on the same day', () => {
    const day = { category: 'NOTE', startDate: new Date('2026-02-20') }
    const events = buildWellnessEventOverlays({
      calendarNotes: [
        { ...day, id: 'travel', title: 'Travel to NYC' },
        { ...day, id: 'rest', title: 'Recovery after flight' }
      ]
    })
    expect(events.map(({ label, kind }) => [label, kind])).toEqual([
      ['Travel to NYC', 'travel'],
      ['Recovery after flight', 'recovery']
    ])
  })

  it('distinguishes illness from hills, treadmills and Achilles injuries', () => {
    const date = new Date('2026-02-20')
    const events = buildWellnessEventOverlays({
      calendarNotes: [
        { id: 'hills', title: 'Hill repeats', description: 'On the treadmill', startDate: date },
        { id: 'ill', title: 'Feeling ill', startDate: date },
        { id: 'fever', title: 'Illness', startDate: date }
      ],
      wellnessEntries: [{ id: 'w', date, tags: 'Achilles injury' }]
    })
    expect(events.map((event) => event.id)).not.toContain('calendar:hills')
    expect(events.filter((event) => event.kind === 'sick')).toHaveLength(2)
    expect(events.find((event) => event.label === 'Achilles Injury')?.kind).toBe('injured')
  })

  it('merges adjacent daily wellness tags into a single overlay band', () => {
    const events = buildWellnessEventOverlays({
      wellnessEntries: [
        {
          id: 'w1',
          date: new Date('2026-02-20T00:00:00Z'),
          tags: 'Sick'
        },
        {
          id: 'w2',
          date: new Date('2026-02-21T00:00:00Z'),
          tags: 'Sick'
        }
      ]
    })

    expect(events).toHaveLength(1)
    expect(events[0].label).toBe('Sick')
    expect(events[0].startDate.toISOString()).toBe('2026-02-20T00:00:00.000Z')
    expect(events[0].endDate.toISOString()).toBe('2026-02-21T00:00:00.000Z')
  })

  it('keeps ranged calendar wellness notes as overlay bands', () => {
    const events = buildWellnessEventOverlays({
      calendarNotes: [
        {
          id: 'n1',
          title: 'Sick',
          category: 'SICK',
          startDate: new Date('2026-02-24T00:00:00Z'),
          endDate: new Date('2026-02-27T00:00:00Z')
        }
      ]
    })

    expect(events).toHaveLength(1)
    expect(events[0].label).toBe('Sick')
    expect(events[0].startDate.toISOString()).toBe('2026-02-24T00:00:00.000Z')
    expect(events[0].endDate.toISOString()).toBe('2026-02-27T00:00:00.000Z')
  })
})

describe('formatWellnessEventsForPrompt', () => {
  it.each(['America/Los_Angeles', 'Pacific/Auckland', 'UTC'])(
    'keeps the stored calendar days for an athlete in %s',
    (timezone) => {
      const events = buildWellnessEventOverlays({
        calendarNotes: [
          {
            id: 'n1',
            title: 'Sick',
            category: 'SICK',
            startDate: new Date('2026-03-10T00:00:00Z'),
            endDate: new Date('2026-03-12T00:00:00Z')
          }
        ]
      })

      expect(formatWellnessEventsForPrompt(events, timezone)).toContain(
        '- 2026-03-10 to 2026-03-12: '
      )
    }
  )
})

describe('getWellnessEventOverlaysForUser', () => {
  it.each([
    ['2026-01-01T00:00:00Z', 0],
    ['2026-05-07T00:00:00Z', 1]
  ])('takes a note without an end from %s as one day', async (startDate, count) => {
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([
      { id: 'n1', title: 'Sick', category: 'SICK', startDate: new Date(startDate), endDate: null }
    ] as any)

    const events = await getWellnessEventOverlaysForUser('user-1', {
      startDate: new Date('2026-05-07T00:00:00Z'),
      endDate: new Date('2026-05-20T23:59:59Z')
    })

    expect(events).toHaveLength(count)
  })

  it('ends an Intervals.icu note on its last day (CW-1353)', async () => {
    const note = {
      id: 'n1',
      title: 'Sick',
      category: 'SICK',
      source: 'intervals',
      startDate: new Date('2026-02-09T00:00:00Z'),
      endDate: new Date('2026-02-16T00:00:00Z'),
      rawJson: { end_date_local: '2026-02-16T00:00:00' }
    }
    // Answers with the selected columns only, like the database.
    vi.mocked(prisma.calendarNote.findMany).mockImplementation((async ({ select }: any) => [
      Object.fromEntries(Object.entries(note).filter(([column]) => select[column]))
    ]) as any)
    const load = (startDate: string) =>
      getWellnessEventOverlaysForUser('user-1', {
        startDate: new Date(startDate),
        endDate: new Date('2026-02-16T00:00:00Z')
      })

    const events = await load('2026-02-02T00:00:00Z')
    expect(getActiveWellnessEventsForDate(events, new Date('2026-02-15T00:00:00Z'))).toHaveLength(1)
    expect(getActiveWellnessEventsForDate(events, new Date('2026-02-16T00:00:00Z'))).toEqual([])
    expect(await load('2026-02-16T00:00:00Z')).toEqual([])
  })
})

describe('the injury field of a day', () => {
  const events = (injury: string | null, rest = {}) =>
    buildWellnessEventOverlays({
      wellnessEntries: [{ id: 'w', date: new Date('2026-02-20T00:00:00Z'), injury, ...rest }]
    }).map(({ label, kind, description }) => ({ label, kind, description }))

  it('is an event of its own', () => {
    const injured = { label: 'Injured', kind: 'injured' }
    expect(events('Injured')).toEqual([{ ...injured, description: null }])
    expect(events('4', { comments: 'Fell' })).toEqual([{ ...injured, description: 'Fell' }])
    expect(events('Sore achilles')).toEqual([{ ...injured, description: 'Sore achilles' }])
  })

  it('is no event without an injury, or when a tag says the same', () => {
    for (const injury of [null, '', '1', '2', 'None']) expect(events(injury)).toEqual([])
    expect(events('4', { tags: 'Injury' })).toHaveLength(1)
  })

  it('is read for the period', async () => {
    await getWellnessEventOverlaysForUser('u', { startDate: new Date(), endDate: new Date() })
    const { wellnessRepository } =
      await import('../../../../../server/utils/repositories/wellnessRepository')
    expect(vi.mocked(wellnessRepository.getForUser).mock.lastCall![1]!.select).toMatchObject({
      injury: true
    })
  })
})

describe('logged events in the prompts', () => {
  it('lists a logged illness with its severity on the athlete day', async () => {
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
    vi.mocked(prisma.athleteJourneyEvent.findMany).mockResolvedValue([
      {
        id: 'e1',
        timestamp: new Date('2026-03-06T05:00:00Z'),
        eventType: 'WELLNESS_CHECK',
        category: 'FATIGUE',
        severity: 9,
        description: 'Fever since Monday'
      }
    ] as any)
    const range = { startDate: new Date('2026-03-01'), endDate: new Date('2026-03-05') }

    expect(await getWellnessEventOverlaysForUser('user-1', range)).toEqual([])
    const events = await getWellnessEventOverlaysForUser('user-1', {
      ...range,
      loggedEventsTimezone: 'Pacific/Honolulu'
    })
    const [active] = getActiveWellnessEventsForDate(events, new Date('2026-03-05'))
    expect(active).toMatchObject({
      label: 'Illness, severity 9/10',
      description: 'Fever since Monday'
    })
  })
})

it('keeps an event that a tag imported meanwhile says too, and misses one that is gone', () => {
  const date = new Date('2026-03-05T00:00:00Z')
  const calendarNotes = [{ id: 'n', title: 'Flu', category: 'SICK', startDate: date }]
  const read = buildWellnessEventOverlays({ calendarNotes })
  const tagged = buildWellnessEventOverlays({
    calendarNotes,
    wellnessEntries: [{ id: 'w', date, tags: 'Sick' }]
  })

  expect(tagged.map(({ source }) => source)).toEqual(['wellness_tag'])
  expect(hasOutdatedEvent(read, tagged)).toBe(false)
  expect(hasOutdatedEvent(read, [])).toBe(true)
})
