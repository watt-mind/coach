import { describe, expect, it, vi } from 'vitest'

import {
  easeForRecovery,
  findRecoveryNeed,
  limitsForRecovery
} from '../../../../../server/utils/plans/recovery-need'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))

const today = new Date('2026-03-16')
const event = (kind: string, endDate: string, extra = {}) =>
  ({
    kind,
    label: kind,
    source: 'wellness_tag',
    startDate: new Date(endDate),
    endDate: new Date(endDate),
    ...extra
  }) as any
const fit = (ctl: number, atl: number) => ({ ctl, atl, tsb: ctl - atl })
const find = (input: Partial<Parameters<typeof findRecoveryNeed>[0]> = {}) =>
  findRecoveryNeed({
    events: [],
    fitness: fit(50, 50),
    today,
    firstDay: new Date('2026-03-17'),
    hasKnownFitness: true,
    ...input
  })
const recent = { weeklyMinutes: 400, weeklyTss: 350, longestRunMinutes: 100 }
const need = { reason: 'severe fatigue', share: 0.5, isRestFine: true }

describe('findRecoveryNeed (CW-1635)', () => {
  it('needs none for a healthy athlete in normal training', () => {
    expect(find({ fitness: fit(50, 70) })).toBeNull()
  })

  it('grows with the fatigue', () => {
    expect(find({ fitness: fit(45, 84) })?.share).toBe(0.7)
    expect(find({ fitness: fit(45, 94) })?.share).toBe(0.5)
  })

  it('does not trust the fatigue of a short history or for a later week', () => {
    expect(find({ fitness: fit(45, 94), hasKnownFitness: false })).toBeNull()
    expect(find({ fitness: fit(45, 94), firstDay: new Date('2026-03-23') })).toBeNull()
  })

  it('counts an illness for five days after its last day', () => {
    expect(find({ events: [event('sick', '2026-03-12')] })?.reason).toBe('a recent illness')
    expect(find({ events: [event('sick', '2026-03-11')] })).toBeNull()
  })

  it('takes one hard day and the load of very fit athletes as normal', () => {
    expect(find({ fitness: fit(63.5, 88.7) })).toBeNull()
    expect(find({ fitness: fit(120, 165) })).toBeNull()
  })

  it('counts every logged injury, but muscle pain only when it is strong', () => {
    const logged = (label: string) => [
      event('injured', '2026-03-15', { source: 'journey_event', label })
    ]
    expect(find({ events: logged('Injury, severity 3/10') })?.share).toBe(0.7)
    expect(find({ events: logged('Injury or muscle pain, severity 6/10') })).toBeNull()
    expect(find({ events: logged('Injury or muscle pain, severity 8/10') })?.share).toBe(0.7)
  })

  it('goes by the category of a calendar note, not by words in its title', () => {
    const note = (label: string) => [
      event('injured', '2026-03-15', { source: 'calendar_note', label })
    ]
    expect(find({ events: note('Injured') })).not.toBeNull()
    expect(find({ events: note('Recovered from injury') })).toBeNull()
  })

  it('does not ease again and again for an injury noted on every day', () => {
    const daily = event('injured', '2026-03-16', { startDate: new Date('2026-03-03') })
    expect(find({ events: [daily] })).toBeNull()
    const fresh = event('injured', '2026-03-15', {
      source: 'journey_event',
      label: 'Injury, severity 6/10'
    })
    expect(find({ events: [daily, fresh] })?.share).toBe(0.7)
  })

  it('takes only rest as an answer for illness, injury and severe fatigue', () => {
    expect(find({ fitness: fit(45, 84) })?.isRestFine).toBe(false)
    expect(find({ fitness: fit(45, 94) })?.isRestFine).toBe(true)
    const events = [event('injured', '2026-03-15')]
    expect(find({ events })?.isRestFine).toBe(true)
    expect(find({ events, fitness: fit(45, 84) })?.isRestFine).toBe(true)
  })

  it('leaves out what the athlete noted as over, slight or fine', () => {
    expect(find({ events: [event('sick', '2026-03-15', { isHarmless: true })] })).toBeNull()
    expect(find({ events: [event('injured', '2026-03-15', { isHarmless: true })] })).toBeNull()
  })

  it('takes the lowest share of several reasons and names them all', () => {
    expect(find({ events: [event('sick', '2026-03-15')], fitness: fit(45, 95) })).toEqual({
      reason: 'a recent illness and severe fatigue',
      share: 0.5,
      isRestFine: true
    })
  })
})

describe('easeForRecovery', () => {
  const target = { volumeTargetMinutes: 420, tssTarget: 420 }

  it('lowers the target to a share of the usual week, and the load with it', () => {
    expect(easeForRecovery(target, recent, need)).toEqual({
      volumeTargetMinutes: 200,
      tssTarget: 200
    })
  })

  it('leaves a week that is light already, and one without a need', () => {
    expect(easeForRecovery({ volumeTargetMinutes: 180, tssTarget: 150 }, recent, need)).toBeNull()
    expect(easeForRecovery(target, recent, null)).toBeNull()
  })

  it('never makes it a week off, which a target of zero means', () => {
    const little = { ...recent, weeklyMinutes: 0 }
    expect(easeForRecovery(target, little, need)?.volumeTargetMinutes).toBe(126)
    const small = { volumeTargetMinutes: 100, tssTarget: null }
    expect(easeForRecovery(small, little, need)?.volumeTargetMinutes).toBe(60)
  })

  it('takes a share of the plan without recordings', () => {
    expect(easeForRecovery(target, null, need)?.volumeTargetMinutes).toBe(210)
  })

  it('does not shrink with weeks that were eased before', () => {
    const eased = { ...recent, weeklyMinutes: 250, usualWeeklyMinutes: 400 }
    expect(easeForRecovery(target, eased, need)?.volumeTargetMinutes).toBe(200)
  })

  it('eases only the first seven days of a longer period', () => {
    const target = { volumeTargetMinutes: 900, tssTarget: null }
    expect(easeForRecovery(target, recent, need, 14)?.volumeTargetMinutes).toBe(600)
  })
})

describe('limitsForRecovery', () => {
  const limits = { maxMinutes: 480, maxTss: 420, maxRunMinutes: 115 }

  it('allows no growth while the athlete recovers', () => {
    expect(limitsForRecovery(limits, recent, need)).toEqual({
      maxMinutes: 240,
      maxTss: 210,
      maxRunMinutes: 50
    })
  })

  it('keeps the limits without a need and adds none that were not there', () => {
    expect(limitsForRecovery(limits, recent, null)).toBe(limits)
    expect(limitsForRecovery({ maxRunMinutes: 60 }, recent, need)).toEqual({ maxRunMinutes: 50 })
  })
})
