import { describe, expect, it } from 'vitest'
import { isKeySession } from '../../../../server/utils/proactive-alerts'
import { findStartTime, type DayAvailability } from '../../../../server/utils/start-time-slots'
import { formatDateUTC } from '../../../../server/utils/date'
import {
  buildPlanProposal,
  type PlanSession,
  type ProposalInputs
} from '../../../../server/utils/plan-proposal-rules'

// A Wednesday; the week ends on Sunday the 14th
const today = new Date('2026-06-10T00:00:00Z')
const dayFrom = (days: number) => new Date(today.getTime() + days * 86_400_000)
const key = (days: number) => dayFrom(days).toISOString().slice(0, 10)

const session = (days: number, extra: Partial<PlanSession> = {}): PlanSession => ({
  id: `s${days}`,
  date: dayFrom(days),
  title: 'Session',
  type: 'Ride',
  category: 'WORKOUT',
  durationSec: 3600,
  tss: 50,
  workIntensity: 0.7,
  startTime: null,
  weekEnd: new Date('2026-06-14T23:59:59Z'),
  ...extra
})
const hard = (days: number, extra = {}) => session(days, { tss: 90, workIntensity: 0.9, ...extra })

const propose = (planSessions: PlanSession[], inputs: Partial<ProposalInputs> = {}) =>
  buildPlanProposal({
    today,
    planSessions,
    plannedDays: new Set(
      planSessions
        .filter(({ type }) => type !== 'Rest')
        .map(({ date }) => date.toISOString().slice(0, 10))
    ),
    missedIds: new Set(planSessions.filter(({ date }) => date < today).map(({ id }) => id)),
    doneIds: new Set(),
    trainedDays: new Set([key(-6)]),
    doneByHandDays: new Set(),
    hardDays: new Set(
      planSessions
        .filter((s) => s.date >= today && isKeySession(s))
        .map((s) => s.date.toISOString().slice(0, 10))
    ),
    unwellDays: new Set(),
    notedUnwellDays: new Set(),
    unwellEnds: new Set(),
    eventDays: new Set(),
    isAway: false,
    blockedDays: new Set(),
    findStart: ({ startTime }) => startTime,
    weekTss: 300,
    monthTss: 1200,
    ...inputs
  })

describe('a missed key session (CW-1384)', () => {
  it('leaves a missed calendar event on its original date', () => {
    expect(propose([hard(-1, { category: 'EVENT' })])).toBeNull()
  })

  it('moves to the first free day of its week', () => {
    expect(propose([hard(-1), session(0)])).toEqual({
      kind: 'MISSED',
      changes: [
        {
          action: 'MOVE',
          workoutId: 's-1',
          title: 'Session',
          type: 'Ride',
          date: key(-1),
          to: key(1)
        }
      ]
    })
  })

  const target = (sessions: PlanSession[], inputs: Partial<ProposalInputs> = {}) => {
    const change = propose([hard(-1), ...sessions], inputs)?.changes[0]
    return change?.action === 'MOVE' ? change.to : null
  }

  it('keeps clear of other key sessions, races and days without time', () => {
    expect(target([])).toBe(key(0))
    // Thursday and Friday lie next to or on Friday's key session, Saturday too
    expect(target([session(0), hard(2)])).toBeNull()
    expect(target([], { eventDays: new Set([key(2)]) })).toBeNull()
    expect(target([], { blockedDays: new Set([key(0)]) })).toBe(key(1))
    // Friday only
    expect(
      target([], { findStart: (_, date) => (date.getUTCDay() === 5 ? null : undefined) })
    ).toBe(key(2))
    expect(target([], { trainedDays: new Set([key(0)]) })).toBe(key(1))
  })

  it('takes the start time that the day has room for', () => {
    const sessions = [hard(-1, { startTime: '06:00' })]
    const change = { action: 'MOVE', to: key(0) }
    expect(propose(sessions)?.changes[0]).not.toHaveProperty('startTime')
    expect(propose(sessions, { findStart: () => '18:00' })?.changes).toMatchObject([
      { ...change, startTime: '18:00', fromTime: '06:00' }
    ])
  })

  it('leaves a day after a hard workout and two after a race', () => {
    expect(target([], { hardDays: new Set([key(-1)]) })).toBe(key(1))
    expect(target([], { eventDays: new Set([key(-1)]) })).toBe(key(2))
  })

  it('is not offered without any workout, when the sync may have stopped', () => {
    expect(propose([hard(-1)], { trainedDays: new Set() })).toBeNull()
  })

  it('stays in its week and leaves a day without training', () => {
    const weekEnd = dayFrom(0)
    expect(propose([hard(-1, { weekEnd }), session(0, { weekEnd })])).toBeNull()
    expect(
      target([session(0), session(2), session(3), session(4)], { trainedDays: new Set([key(-2)]) })
    ).toBeNull()
  })

  it('is only offered for key sessions that are recent and really missed', () => {
    expect(propose([session(-1)])).toBeNull()
    expect(propose([hard(-4)])).toBeNull()
    expect(propose([hard(-1)], { missedIds: new Set() })).toBeNull()
    expect(propose([hard(-1, { category: 'RACE_B' })])).toBeNull()
  })

  it('passes over a harder session whose week is over, or that cannot move', () => {
    const lastWeek = hard(-2, { tss: 120, weekEnd: dayFrom(-1) })
    expect(propose([lastWeek, hard(-1)])?.changes).toMatchObject([{ workoutId: 's-1' }])
    const long = hard(-2, { tss: 120, durationSec: 14400 })
    const findStart = ({ durationSec }: PlanSession) => (durationSec === 3600 ? null : undefined)
    expect(propose([long, hard(-1)], { findStart })?.changes).toMatchObject([{ workoutId: 's-1' }])
  })

  it('is not offered to somebody who was ill or away', () => {
    expect(propose([hard(-1)], { unwellDays: new Set([key(-4)]) })).toBeNull()
    expect(propose([hard(-1)], { isAway: true })).toBeNull()
  })
})

describe('an illness or injury', () => {
  it('skips three days and shortens the three after them', () => {
    const proposal = propose(
      [
        session(0),
        hard(2),
        session(1, { type: 'Rest' }),
        hard(4, { durationSec: 5400 }),
        session(6)
      ],
      { unwellDays: new Set([key(0)]) }
    )
    expect(proposal?.kind).toBe('UNWELL')
    expect(proposal?.changes).toMatchObject([
      { action: 'SKIP', workoutId: 's0' },
      { action: 'SKIP', workoutId: 's2' },
      { action: 'SHORTEN', workoutId: 's4', fromSec: 5400, toSec: 3300, fromTss: 90, toTss: 55 }
    ])
  })

  it('follows an illness that was entered for longer, and leaves races alone', () => {
    const unwellDays = new Set([0, 1, 2, 3, 4].map(key))
    const proposal = propose([hard(4), hard(5, { category: 'RACE_A' })], { unwellDays })
    expect(proposal?.changes).toMatchObject([{ action: 'SKIP', workoutId: 's4' }])
  })

  it('plans no return while the illness goes on after the days off', () => {
    const sessions = [0, 6, 7, 8, 9].map((days) => session(days))
    const until = (last: number) => ({
      unwellDays: new Set(Array.from({ length: last + 1 }, (_, i) => key(i))),
      unwellEnds: new Set([key(last)])
    })
    expect(propose(sessions, until(10))?.changes).toMatchObject([
      { action: 'SKIP', workoutId: 's0' },
      { action: 'SKIP', workoutId: 's6' }
    ])
    expect(propose(sessions, until(6))?.changes.map(({ action }) => action)).toEqual([
      'SKIP',
      'SKIP',
      'SHORTEN',
      'SHORTEN',
      'SHORTEN'
    ])
  })

  it('starts the return on the day after an entered end', () => {
    const sessions = [0, 1, 2, 3].map((days) => session(days))
    const actions = (last: number) =>
      propose(sessions, {
        unwellDays: new Set([key(-2), key(-1), key(last)]),
        unwellEnds: new Set([key(last)])
      })?.changes.map(({ action, date }) => `${action} ${date}`)
    expect(actions(-1)).toEqual([0, 1, 2].map((days) => `SHORTEN ${key(days)}`))
    expect(actions(0)).toEqual([
      `SKIP ${key(0)}`,
      ...[1, 2, 3].map((days) => `SHORTEN ${key(days)}`)
    ])
  })

  it('leaves out only the session that is done, not the others of that day', () => {
    const sessions = [session(0, { type: 'Swim', id: 'swim' }), session(0, { type: 'Run' })]
    const proposal = propose(sessions, {
      unwellDays: new Set([key(0)]),
      trainedDays: new Set([key(0)]),
      doneIds: new Set(['swim'])
    })
    expect(proposal?.changes).toMatchObject([{ action: 'SKIP', workoutId: 's0' }])
  })

  it('is over two days later', () => {
    expect(propose([hard(1)], { unwellDays: new Set([key(-2)]) })).toBeNull()
  })
})

describe('a week far below the plan', () => {
  const missed = [session(-5), session(-4), session(-2)]
  const next = [session(1, { tss: 150, durationSec: 7200 }), session(3, { tss: 150 })]

  it('shortens the next week to a safe step up', () => {
    const proposal = propose([...missed, ...next], { weekTss: 40, monthTss: 800 })
    // 200 a week as usual, so 260 of the planned 300
    expect(proposal).toMatchObject({
      kind: 'LOW_WEEK',
      changes: [
        { workoutId: 's1', toSec: 6300 },
        { workoutId: 's3', toSec: 3000 }
      ]
    })
  })

  it('does not count sessions that were only done a day late', () => {
    const load = { weekTss: 40, monthTss: 400 }
    const sessions = [
      session(-5, { tss: 20 }),
      session(-4, { tss: 20 }),
      session(-2, { tss: 120 }),
      session(2, { tss: 250, durationSec: 7200 })
    ]
    expect(propose(sessions, load)?.kind).toBe('LOW_WEEK')
    expect(propose(sessions, { ...load, missedIds: new Set(['s-2']) })?.kind).toBe('MISSED')
  })

  it('waits until the athlete is well again', () => {
    const load = { weekTss: 40, monthTss: 800 }
    const unwellDays = new Set([key(-1)])
    // The illness itself has nothing left to change
    const sessions = [...missed, session(6, { tss: 300, durationSec: 7200 })]
    expect(propose(sessions, load)?.kind).toBe('LOW_WEEK')
    expect(propose(sessions, { ...load, unwellDays })).toBeNull()
  })

  it('leaves the plan alone when the step is small, most was done or nobody trains', () => {
    expect(propose([...missed, ...next], { weekTss: 40, monthTss: 1200 })).toBeNull()
    expect(propose([...missed, ...next], { weekTss: 200, monthTss: 800 })).toBeNull()
    expect(propose([...missed, ...next], { weekTss: 0, monthTss: 0 })).toBeNull()
  })
})

it('keeps moved sessions within remaining compatible availability', () => {
  const ride = hard(-1, { startTime: '06:00' })
  const slot = { startTime: '06:00', duration: 90, activityTypes: ['Ride'] }
  // The first of the days is today, at 09:15
  const findStart = (availability: DayAvailability[]) => (session: PlanSession, date: Date) =>
    findStartTime(availability, date, session, key(0) === formatDateUTC(date) ? 555 : 0)
  const inputs = {
    findStart: findStart([
      { dayOfWeek: 3, slots: [slot] },
      { dayOfWeek: 4, slots: [{ ...slot, duration: 30 }] },
      { dayOfWeek: 5, slots: [{ ...slot, activityTypes: ['Run'] }] },
      { dayOfWeek: 6, slots: [slot] }
    ])
  }
  expect(propose([ride], inputs)?.changes[0]).toMatchObject({ to: key(3) })
  // Without any set times, today still has the afternoon
  expect(propose([ride], { findStart: findStart([]) })?.changes[0]).toMatchObject({ to: key(0) })
})
