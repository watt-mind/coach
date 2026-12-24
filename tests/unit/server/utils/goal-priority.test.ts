import { describe, expect, it } from 'vitest'
import { sortGoalsByPriority } from '../../../../server/utils/goal-priority'

describe('sortGoalsByPriority', () => {
  it('orders HIGH, MEDIUM, LOW and keeps the input order for ties', () => {
    const goals = [
      { id: 'low', priority: 'LOW' },
      { id: 'medium-old', priority: 'MEDIUM' },
      { id: 'high', priority: 'HIGH' },
      { id: 'medium-new', priority: 'MEDIUM' }
    ]

    expect(sortGoalsByPriority(goals).map((goal) => goal.id)).toEqual([
      'high',
      'medium-old',
      'medium-new',
      'low'
    ])
    expect(goals[0]?.id).toBe('low')
  })
})
