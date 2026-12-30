import { describe, expect, it } from 'vitest'
import { applyArchitectRhythm } from '../../../../../server/utils/plans/architect-rhythm'
import { scheduledTotals } from '../../../../../app/utils/session-totals'

const week = (id: string | undefined, isRecovery = false) => ({
  id,
  weekNumber: 1,
  volumeTargetMinutes: isRecovery ? 180 : 300,
  tssTarget: isRecovery ? 150 : 250,
  isRecovery
})

function apply(stored: any[], sent: any[], recoveryRhythm: number) {
  const { weeks } = applyArchitectRhythm({
    plan: { recoveryRhythm: 4, blocks: [{ type: 'BASE', order: 1, weeks: stored }] },
    blocks: [{ type: 'BASE', weeks: sent }],
    recoveryRhythm,
    today: new Date('2027-01-01'),
    datesOf: () => undefined
  })
  return sent.map((entry) => weeks.get(entry))
}

describe('the recovery rhythm in the plan editor (CW-1627)', () => {
  const plan = () => [1, 2, 3, 4, 5, 6].map((n) => ({ ...week(`w${n}`, n === 4), weekNumber: n }))

  it('moves the recovery weeks when the rhythm changes, with their targets', () => {
    const result = apply(plan(), plan(), 3)
    expect(result.map((entry) => entry?.isRecovery)).toEqual([
      undefined,
      undefined,
      true,
      false,
      undefined,
      true
    ])
    expect(result[2]).toMatchObject({ volumeTargetMinutes: 180 })
  })

  it.each([
    ['load', { volumeTargetMinutes: 0, tssTarget: 100 }, { volumeTargetMinutes: 0, tssTarget: 60 }],
    [
      'volume',
      { volumeTargetMinutes: 300, tssTarget: 0 },
      { volumeTargetMinutes: 180, tssTarget: 0 }
    ]
  ])('leaves a week with a target for its %s only without the other (CW-1633)', (_, own, rest) => {
    const third = () => plan().map((entry) => (entry.id === 'w3' ? { ...entry, ...own } : entry))
    expect(apply(third(), third(), 3)[2]).toEqual({ isRecovery: true, ...rest })
    // All weeks have only this target, and the recovery in week 4 goes back to the full one.
    const all = () => plan().map((entry) => ({ ...entry, ...(entry.isRecovery ? rest : own) }))
    expect(apply(all(), all(), 3)[3]).toEqual({ isRecovery: false, ...own })
  })

  it('keeps a recovery week that was chosen by hand', () => {
    const chosen = () => plan().map((entry) => ({ ...entry, isRecovery: entry.id === 'w2' }))
    // w2 stays, and the rhythm counts from it.
    expect(apply(chosen(), chosen(), 3).map((entry) => entry?.isRecovery)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      true,
      undefined
    ])
  })

  it('puts no recovery week right before another one', () => {
    const added = { ...week(undefined), volumeTargetMinutes: 240, tssTarget: 150 }
    delete (added as any).isRecovery
    const sent = [...plan().slice(0, 3), added, ...plan().slice(3)]
    expect(apply(plan(), sent, 4)).toEqual(sent.map(() => undefined))
  })

  it('gives an added week its place in the rhythm', () => {
    const added = { ...week(undefined), volumeTargetMinutes: 240, tssTarget: 150 }
    delete (added as any).isRecovery
    const result = apply(plan().slice(0, 3), [...plan().slice(0, 3), added], 4)
    expect(result).toEqual([
      undefined,
      undefined,
      undefined,
      { isRecovery: true, volumeTargetMinutes: 144, tssTarget: 120 }
    ])
  })
})

describe('a rhythm changed during the plan (CW-1630)', () => {
  const start = (n: number) => new Date(Date.UTC(2027, 0, 4 + (n - 1) * 7))
  const change = (weeks: any[], from: number, to: number, today: Date) => {
    const sent = weeks.map((entry) => ({ ...entry }))
    const { weeks: adjusted } = applyArchitectRhythm({
      plan: {
        isTemplate: false,
        recoveryRhythm: from,
        blocks: [{ type: 'BASE', order: 1, weeks }]
      },
      blocks: [{ type: 'BASE', weeks: sent }],
      recoveryRhythm: to,
      today,
      datesOf: (_, index) => ({ start: start(index + 1), end: start(index + 2) })
    })
    return sent.map((entry) => ({ ...entry, ...adjusted.get(entry) }))
  }
  const plan = (...recovery: number[]) =>
    Array.from({ length: 9 }, (_, index) => ({
      ...week(`w${index + 1}`, recovery.includes(index + 1)),
      weekNumber: index + 1,
      startDate: start(index + 1)
    }))
  const recoveryWeeks = (weeks: any[]) =>
    weeks.filter(({ isRecovery }) => isRecovery).map(({ weekNumber }) => weekNumber)

  it('leaves no automatic recovery week behind when it is changed back', () => {
    const today = new Date('2027-01-27')
    const everyThird = change(plan(4, 8), 4, 3, today)
    expect(recoveryWeeks(everyThird)).toEqual([4, 7])
    expect(recoveryWeeks(change(everyThird, 3, 4, today))).toEqual([4, 8])
    // Also two weeks later
    expect(recoveryWeeks(change(everyThird, 3, 4, new Date('2027-02-10')))).toEqual([4, 8])
  })

  it('still takes the recovery weeks of the first rhythm for automatic', () => {
    // Week 2 was made a recovery week by hand.
    const changed = change(plan(2, 4, 8), 4, 3, new Date('2027-01-13'))
    expect(recoveryWeeks(changed)).toEqual([2, 5, 8])
  })
})

describe('the scheduled totals of the plan editor (CW-1627)', () => {
  it('adds up before rounding and leaves out skipped sessions', () => {
    const session = { durationSec: 20 * 60 + 30, tss: 10.4 }
    expect(
      scheduledTotals([session, session, { ...session, completionStatus: 'SKIPPED' }])
    ).toEqual({ minutes: 41, tss: 21 })
  })
})
