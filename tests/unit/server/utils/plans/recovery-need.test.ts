import { describe, expect, it, vi } from 'vitest'

import {
  easeForRecovery,
  findRecoveryNeed,
  limitsForRecovery
} from '../../../../../server/utils/plans/recovery-need'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))

const today = new Date('2026-03-16')
const event = (kind: string, endDate: string, extra = {}) =>
  ({ kind, label: kind, source: 'wellness_tag', endDate: new Date(endDate), ...extra }) as any
const find = (input: Partial<Parameters<typeof findRecoveryNeed>[0]> = {}) =>
  findRecoveryNeed({
    events: [],
    fitness: { tsb: 0 },
    today,
    firstDay: new Date('2026-03-17'),
    hasKnownFitness: true,
    ...input
  })
const recent = { weeklyMinutes: 400, weeklyTss: 350, longestRunMinutes: 100 }
const need = { reason: 'severe fatigue', share: 0.5 }

describe('findRecoveryNeed (CW-1635)', () => {
  it('needs none for a healthy athlete in normal training', () => {
    expect(find({ fitness: { tsb: -20 } })).toBeNull()
  })

  it('grows with the fatigue', () => {
    expect(find({ fitness: { tsb: -30 } })?.share).toBe(0.7)
    expect(find({ fitness: { tsb: -48 } })?.share).toBe(0.5)
  })

  it('does not trust the fatigue of a short history or for a later week', () => {
    expect(find({ fitness: { tsb: -48 }, hasKnownFitness: false })).toBeNull()
    expect(find({ fitness: { tsb: -48 }, firstDay: new Date('2026-03-23') })).toBeNull()
  })

  it('counts an illness for five days after its last day', () => {
    expect(find({ events: [event('sick', '2026-03-12')] })?.reason).toBe('a recent illness')
    expect(find({ events: [event('sick', '2026-03-11')] })).toBeNull()
  })

  it('ignores mild muscle pain from the recovery log', () => {
    const logged = (severity: number) =>
      event('injured', '2026-03-15', {
        source: 'journey_event',
        label: `Injury or muscle pain, severity ${severity}/10`
      })
    expect(find({ events: [logged(3)] })).toBeNull()
    expect(find({ events: [logged(6)] })?.share).toBe(0.7)
  })

  it('takes the lowest share of several reasons and names them all', () => {
    expect(find({ events: [event('sick', '2026-03-15')], fitness: { tsb: -50 } })).toEqual({
      reason: 'a recent illness and severe fatigue',
      share: 0.5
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

  it('leaves a week that is light already, and one without a need or recordings', () => {
    expect(easeForRecovery({ volumeTargetMinutes: 180, tssTarget: 150 }, recent, need)).toBeNull()
    expect(easeForRecovery(target, recent, null)).toBeNull()
    expect(easeForRecovery(target, null, need)).toBeNull()
  })

  it('never makes it a week off, which a target of zero means', () => {
    const little = { ...recent, weeklyMinutes: 0 }
    expect(easeForRecovery(target, little, need)?.volumeTargetMinutes).toBe(60)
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
