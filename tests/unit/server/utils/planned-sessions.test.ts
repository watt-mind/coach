import { describe, expect, it } from 'vitest'
import { countDueSessions } from '../../../../server/utils/planned-sessions'
import { withAnswerLabels } from '../../../../server/utils/coaching-request-answers'
import { isPlannedNote } from '../../../../shared/planned-note'

const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
const row = (date: string, completed: boolean | null, count = 1) => ({
  date: day(date),
  completed,
  _count: { _all: count }
})

describe('countDueSessions', () => {
  const today = day('2026-03-10')
  const since = day('2026-03-03')

  it('does not count an open session of today as missed', () => {
    expect(countDueSessions([row('2026-03-10', false)], today, since)).toEqual({
      plannedCount: 0,
      completedCount: 0,
      openTodayCount: 1
    })
  })

  it('leaves skipped sessions out of both open and due counts', () => {
    const rows = [
      { ...row('2026-03-09', false), completionStatus: 'SKIPPED' },
      { ...row('2026-03-10', false, 2), completionStatus: 'SKIPPED' },
      row('2026-03-10', false),
      row('2026-03-10', true)
    ]
    expect(countDueSessions(rows, today, since)).toEqual({
      plannedCount: 1,
      completedCount: 1,
      openTodayCount: 1
    })
  })

  it('counts past sessions, and today once done', () => {
    const rows = [
      row('2026-03-02', true),
      row('2026-03-03', null),
      row('2026-03-09', true, 2),
      row('2026-03-10', true),
      row('2026-03-11', false)
    ]
    expect(countDueSessions(rows, today, since)).toEqual({
      plannedCount: 4,
      completedCount: 3,
      openTodayCount: 0
    })
  })
})

describe('coach notes', () => {
  it('are told apart by type or category', () => {
    expect(isPlannedNote({ type: 'Note' })).toBe(true)
    expect(isPlannedNote({ type: 'Ride', category: 'Note' })).toBe(true)
    expect(isPlannedNote({ type: 'Ride', category: 'Workout' })).toBe(false)
  })
})

describe('withAnswerLabels', () => {
  it('adds the label of the chosen option and leaves free text alone', () => {
    const [request] = withAnswerLabels(
      [
        {
          answers: [
            { fieldId: 'level', answer: 'beginner' },
            { fieldId: 'goal', answer: 'A marathon' }
          ]
        }
      ],
      [{ id: 'level', options: [{ id: 'b', label: 'Beginner', value: 'beginner' }] }]
    )
    expect(request!.answers).toEqual([
      { fieldId: 'level', answer: 'beginner', optionId: 'b', optionLabel: 'Beginner' },
      { fieldId: 'goal', answer: 'A marathon' }
    ])
  })
})
