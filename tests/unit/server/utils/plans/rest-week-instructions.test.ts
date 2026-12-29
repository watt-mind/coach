import { describe, expect, it } from 'vitest'
import { asksForRestWeek, mentionsRest } from '../../../../../server/utils/plans/interruptions'

describe('instructions that ask for a week of rest (CW-1538)', () => {
  it.each([
    'I want a rest week in the middle.',
    'No training from 10 to 16 August',
    'Ruhewoche nach dem Rennen',
    'No puedo entrenar esta semana',
    'Une semaine de repos',
    'Legyen egy pihenőhét',
    'Una settimana di riposo',
    'Rustweek',
    'неделя отдыха',
    '第2週は休み',
    '本周休息',
    'Week 3 off',
    'Vacation, no training',
    "I can't train this week",
    'Diese Woche kann ich nicht trainieren',
    'Eine Woche Pause',
    'Rust in week 4'
  ])('finds one in "%s"', (text) => expect(asksForRestWeek(text)).toBe(true))

  it.each([
    'Use flat routes.',
    '2 rest days per week',
    'Rest on Fridays every week',
    'Weekends off',
    'I cannot train more than 5 hours a week',
    '周五休息',
    'Keep the rest the same as last week',
    'No rest week please',
    'Keine Ruhewoche',
    'Ruhepuls diese Woche hoch',
    'I have two days off this week',
    'I need rest twice a week',
    'Zwei Tage pro Woche frei',
    'Un jour de repos par semaine',
    '週に2日休みたい',
    'каждую неделю день отдыха',
    'Easy week, rest when needed',
    'Coming back from a week off',
    'Rest week every 4 weeks',
    'No training camp this year',
    'I cannot train indoors',
    'Cannot train 3 days in a row',
    '3. Woche Pause',
    '',
    null
  ])('finds none in "%s"', (text) => expect(asksForRestWeek(text)).toBe(false))

  it('looks at the number of the week', () => {
    expect(asksForRestWeek('Weeks 2-3 off', [2])).toBe(true)
    expect(asksForRestWeek('Weeks 2-3 off', [1, 5])).toBe(false)
    expect(asksForRestWeek('Weeks 1 and 4 off', [4])).toBe(true)
    expect(asksForRestWeek('Weeks 1 and 4 off', [2])).toBe(false)
    expect(asksForRestWeek('第2週は休み', [3])).toBe(false)
  })

  it('tells words about rest from other wishes', () => {
    expect(mentionsRest('Two rest days per week')).toBe(true)
    expect(mentionsRest('Use flat routes.')).toBe(false)
  })
})
