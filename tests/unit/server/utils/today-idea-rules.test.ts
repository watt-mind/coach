import { describe, expect, it } from 'vitest'
import {
  isEasy,
  pickIdeas,
  repeatableWorkouts,
  wasHardDay,
  type PastSession
} from '../../../../server/utils/today-idea-rules'
import type { WorkoutIdea } from '../../../../shared/today-ideas'

const TODAY = '2027-01-02'
const session = (day: string, more: Partial<PastSession> = {}): PastSession => ({
  id: `${day}-${more.title ?? 'Endurance'}`,
  title: 'Endurance',
  type: 'Ride',
  day,
  durationSec: 3600,
  tss: 45,
  intensity: 0.67,
  ...more
})
const idea = (more: Partial<WorkoutIdea> = {}): WorkoutIdea => ({
  source: 'library',
  id: 'sweet-spot',
  title: 'Sweet spot',
  type: 'Ride',
  durationSec: 4500,
  tss: 72,
  workIntensity: 0.85,
  ...more
})
const pick = (more: Partial<Parameters<typeof pickIdeas>[0]>) =>
  pickIdeas({ today: TODAY, next: null, library: [], sessions: [], easyOnly: false, ...more })

describe('repeatableWorkouts', () => {
  it('lists a workout once, as it was last done, and counts the recent ones of its length', () => {
    const [ride, ...others] = repeatableWorkouts(
      [
        session('2026-12-10'),
        session('2026-12-28', { title: 'Morning Endurance' }),
        session('2026-12-20', { durationSec: 3 * 3600 }),
        session('2026-10-20')
      ],
      TODAY
    )
    expect(others).toEqual([])
    expect(ride).toMatchObject({ title: 'Endurance', day: '2026-12-28', times: 2 })
  })

  it('prefers the one with a plan, for its steps, and leaves out a few minutes', () => {
    const plan = {
      id: 'plan',
      title: 'Endurance',
      type: 'Ride',
      durationSec: 3500,
      tss: 50,
      workIntensity: 0.7
    }
    const found = repeatableWorkouts(
      [
        session('2026-12-28'),
        session('2026-12-20', { plan }),
        session('2026-12-29', { title: 'Test', durationSec: 120 })
      ],
      TODAY
    )
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ planId: 'plan', tss: 50, day: '2026-12-28', times: 2 })
  })
})

describe('wasHardDay', () => {
  const usual = ['2026-12-20', '2026-12-22', '2026-12-25'].map((day) => session(day))
  it('compares the load of the day with a usual training day', () => {
    expect(wasHardDay([...usual, session('2027-01-01', { tss: 110 })], '2027-01-01')).toBe(true)
    expect(wasHardDay([...usual, session('2027-01-01', { tss: 50 })], '2027-01-01')).toBe(false)
    expect(wasHardDay(usual, '2027-01-01')).toBe(false)
  })
})

describe('pickIdeas', () => {
  it('offers the next session, one from the library and what is done often', () => {
    const next = idea({ source: 'plan', id: 'next', title: 'Threshold', day: '2027-01-03' })
    const ideas = pick({
      next,
      library: [idea(), idea({ id: 'other', title: 'Over-unders' })],
      sessions: [
        session('2026-12-10'),
        session('2026-12-17'),
        session('2026-12-29', { title: 'Hills' })
      ]
    })
    expect(ideas.map(({ title }) => title)).toEqual(['Threshold', 'Sweet spot', 'Endurance'])
  })

  it('offers only easy ones after a hard day, and an easy start when there is none', () => {
    const sessions = [
      session('2026-12-20'),
      session('2026-12-22', { title: 'Hills', intensity: 0.95, tss: 90 })
    ]
    const easy = pick({ easyOnly: true, library: [idea()], sessions })
    expect(easy.map(({ title }) => title)).toEqual(['Endurance'])
    expect(pick({ easyOnly: true, library: [idea()], sessions: [sessions[1]!] })).toMatchObject([
      { source: 'starter', type: 'Ride' }
    ])
  })

  it('offers no library session of another sport, no walk and nothing far too long', () => {
    const ideas = pick({
      library: [idea({ type: 'Swim', title: 'Drills' })],
      sessions: [
        session('2026-12-10'),
        session('2026-12-11'),
        session('2026-12-12', { title: 'Dog', type: 'Walk' }),
        session('2026-12-13', { title: 'Gran Fondo', durationSec: 6 * 3600 })
      ]
    })
    expect(ideas.map(({ title }) => title)).toEqual(['Endurance'])
  })

  it('offers the long rides of who also walks every day', () => {
    const walks = Array.from({ length: 9 }, (_, i) =>
      session(`2026-12-1${i}`, { title: 'Walk', type: 'Walk', durationSec: 1800 })
    )
    const sessions = [...walks, session('2026-12-20', { durationSec: 5400 })]
    expect(pick({ sessions }).map(({ type }) => type)).toEqual(['Ride'])
  })

  it('does not repeat a hard workout of yesterday', () => {
    const hard = session('2027-01-01', { title: 'Hills', intensity: 0.95 })
    expect(pick({ sessions: [hard, session('2026-12-20')] }).map(({ title }) => title)).toEqual([
      'Endurance'
    ])
  })

  it('has something for who starts', () => {
    expect(pick({}).map(({ type }) => type)).toEqual(['Ride', 'Run', 'Walk'])
  })

  it('works out the intensity from the load, and calls an unknown one not easy', () => {
    expect(isEasy(idea({ workIntensity: null, tss: 45, durationSec: 3600 }))).toBe(true)
    expect(isEasy(idea({ workIntensity: 92 }))).toBe(false)
    expect(isEasy(idea({ workIntensity: null, tss: null }))).toBe(false)
  })
})
