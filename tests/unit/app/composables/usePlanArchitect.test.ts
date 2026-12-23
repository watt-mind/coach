// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { usePlanArchitect } from '../../../../app/composables/usePlanArchitect'

mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useRouter', () => () => ({
  push: vi.fn(),
  replace: vi.fn(),
  afterEach: vi.fn(),
  beforeEach: vi.fn(),
  beforeResolve: vi.fn()
}))

mockNuxtImport('useRoute', () => () => ({ query: {} }))
mockNuxtImport('useLibrarySource', () => () => ({ source: ref('user') }))
mockNuxtImport('useFetch', () => () => ({
  data: ref(
    JSON.parse(
      JSON.stringify({
        id: 'plan-123',
        title: 'Marathon Base Plan',
        blocks: [
          {
            id: 'block-1',
            title: 'Block 1',
            weeks: [{ id: 'week-1', weekNumber: 1, workouts: [] }]
          }
        ]
      })
    )
  ),
  status: ref('success'),
  refresh: vi.fn()
}))

describe('usePlanArchitect Composable', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  })

  it('initializes plan architect state and normalizes plan response', () => {
    const { draftPlan, loading, viewMode } = usePlanArchitect('plan-123')

    expect(draftPlan.value).not.toBeNull()
    expect(draftPlan.value.title).toBe('Marathon Base Plan')
    expect(loading.value).toBe(false)
    expect(viewMode.value).toBe('board')
  })

  it('appends a week to the end of a later block after a plan-wide renumber', async () => {
    const fetchMock = vi.fn().mockResolvedValue([])
    vi.stubGlobal('$fetch', fetchMock)
    const { draftPlan, addBlock, addWeekToBlock, savePlan } = usePlanArchitect('plan-123')

    const makeBlock = (blockNumber: number) => ({
      id: `block-${blockNumber}`,
      order: blockNumber,
      weeks: [1, 2, 3, 4].map((n) => ({
        id: `b${blockNumber}-w${n}`,
        weekNumber: n,
        workouts: [{ id: `b${blockNumber}-w${n}-workout`, dayIndex: 0, title: `Session ${n}` }]
      }))
    })
    draftPlan.value = { id: 'plan-123', blocks: [makeBlock(1), makeBlock(2)] }

    addBlock()
    addWeekToBlock('block-2')

    const [, block2, block3] = draftPlan.value.blocks
    const newWeek = block2.weeks[4]
    expect(block2.weeks.map((week: any) => week.id)).toEqual([
      'b2-w1',
      'b2-w2',
      'b2-w3',
      'b2-w4',
      newWeek.id
    ])
    expect(newWeek.id).toMatch(/^temp-week-/)
    expect(newWeek.focus).toBe('Week 5 focus')
    expect(block2.weeks.map((week: any) => week.weekNumber)).toEqual([5, 6, 7, 8, 9])
    expect(block3.weeks.map((week: any) => week.weekNumber)).toEqual([10, 11, 12, 13])

    await savePlan()

    const architectCall = fetchMock.mock.calls.find(
      ([url, options]) => url.endsWith('/architect') && options?.method === 'PATCH'
    )
    const savedWeeks = architectCall![1].body.blocks[1].weeks
    expect(savedWeeks.map((week: any) => [week.id, week.weekNumber])).toEqual([
      ['b2-w1', 1],
      ['b2-w2', 2],
      ['b2-w3', 3],
      ['b2-w4', 4],
      [newWeek.id, 5]
    ])
    expect(savedWeeks.map((week: any) => week.workouts.map((w: any) => w.title))).toEqual([
      ['Session 1'],
      ['Session 2'],
      ['Session 3'],
      ['Session 4'],
      []
    ])
  })
})
