// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { createPinia, setActivePinia } from 'pinia'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { isReactive, nextTick } from 'vue'
import { usePlanArchitect } from '../../../../app/composables/usePlanArchitect'

const api = vi.hoisted(() => ({ response: null as any, refresh: vi.fn() }))

mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useServerMessage', () => () => ({
  serverError: () => undefined,
  errorText: () => undefined
}))
vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))
mockNuxtImport('useRouter', () => () => ({
  push: vi.fn(),
  replace: vi.fn(),
  afterEach: vi.fn(),
  beforeEach: vi.fn(),
  beforeResolve: vi.fn()
}))

mockNuxtImport('useRoute', () => () => ({ query: {} }))
mockNuxtImport('useLibrarySource', () => () => ({ source: ref('user') }))
mockNuxtImport('useFetch', () => () => {
  api.response = ref({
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
  return { data: api.response, status: ref('success'), refresh: api.refresh }
})

// The composable formats dates for the athlete, whose store it finds only inside a component
beforeEach(() => setActivePinia(createPinia()))

describe('usePlanArchitect Composable', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  })

  it('saves the team chosen in publication settings', async () => {
    const { draftPlan, savePlan } = usePlanArchitect('plan-123')
    Object.assign(draftPlan.value, { visibility: 'TEAM', teamId: 'team-42' })
    await savePlan()
    expect(globalThis.$fetch).toHaveBeenCalledWith('/api/library/plans/plan-123/publication', {
      method: 'PATCH',
      body: expect.objectContaining({ teamId: 'team-42' })
    })
  })
  it('saves the plan but opens the details when publishing misses fields', async () => {
    const { draftPlan, savePlan, isPlanEditorOpen, showPublicationErrors, hasUnsavedChanges } =
      usePlanArchitect('plan-123')
    Object.assign(draftPlan.value, { visibility: 'PUBLIC', accessState: 'FREE' })
    await savePlan()

    const urls = vi.mocked(globalThis.$fetch).mock.calls.map(([url]) => url)
    expect(urls).toContain('/api/library/plans/plan-123/architect')
    expect(urls).not.toContain('/api/library/plans/plan-123/publication')
    expect([isPlanEditorOpen.value, showPublicationErrors.value]).toEqual([true, true])
    expect(hasUnsavedChanges.value).toBe(true)
  })
  it('keeps the details open while the address cannot be used', () => {
    const { planDetails, applyPlanDetails, isPlanEditorOpen } = usePlanArchitect('plan-123')
    isPlanEditorOpen.value = true
    planDetails.value.slug = '???'
    applyPlanDetails()
    expect(isPlanEditorOpen.value).toBe(true)

    planDetails.value.slug = 'base'
    applyPlanDetails()
    expect(isPlanEditorOpen.value).toBe(false)
  })
  it('takes over the details only when they are applied', () => {
    const { draftPlan, planDetails, applyPlanDetails, isPlanEditorOpen, hasUnsavedChanges } =
      usePlanArchitect('plan-123')
    isPlanEditorOpen.value = true
    planDetails.value.name = 'Canceled'
    planDetails.value.recoveryRhythm = 3
    isPlanEditorOpen.value = false
    expect(hasUnsavedChanges.value).toBe(false)

    isPlanEditorOpen.value = true
    expect(planDetails.value.name).not.toBe('Canceled')
    planDetails.value.name = 'Applied'
    applyPlanDetails()
    expect([draftPlan.value.name, hasUnsavedChanges.value]).toEqual(['Applied', true])
  })
  it('keeps a week without a focus without one when weeks are renumbered (CW-1627)', () => {
    const { draftPlan, renumberPlan } = usePlanArchitect('plan-123')
    draftPlan.value.blocks[0].weeks[0].focus = null
    renumberPlan()
    expect(draftPlan.value.blocks[0].weeks[0].focus).toBeNull()
  })
  it('turns a week off when the table sets its hours to 0, and keeps a typed load', () => {
    const { draftPlan, updateWeekTarget } = usePlanArchitect('plan-123')
    const week = draftPlan.value.blocks[0].weeks[0]
    Object.assign(week, { volumeTargetMinutes: 300, tssTarget: 200 })
    updateWeekTarget(week.id, 'volumeTargetMinutes', 0)
    expect([week.volumeTargetMinutes, week.tssTarget]).toEqual([0, 0])
    updateWeekTarget(week.id, 'tssTarget', 120)
    expect([week.volumeTargetMinutes, week.tssTarget]).toEqual([0, 120])
  })
  describe('the removal of a block', () => {
    const removal = (workout: object, isTemplate = false) => {
      const architect = usePlanArchitect('plan-123')
      const open = {
        id: 'w',
        dayIndex: 0,
        date: '2999-01-04T00:00:00.000Z',
        managedBy: 'COACH_WATTS'
      }
      architect.draftPlan.value.isTemplate = isTemplate
      architect.draftPlan.value.blocks[0].weeks[0].workouts = [{ ...open, ...workout }]
      architect.requestBlockRemoval('block-1')
      return architect
    }

    it('asks first when it takes open sessions off the calendar', () => {
      const { draftPlan, blockToRemove, confirmBlockRemoval } = removal({})
      expect([blockToRemove.value?.id, draftPlan.value.blocks.length]).toEqual(['block-1', 1])
      confirmBlockRemoval()
      expect([blockToRemove.value, draftPlan.value.blocks.length]).toEqual([null, 0])
    })

    it.each<[string, object, boolean?]>([
      ['of a library plan', {}, true],
      ['with sessions of the athlete', { managedBy: 'USER' }],
      ['with sessions added in this editor before', { externalId: 'tmpl_plan-123_x' }],
      ['with finished sessions', { completed: true }],
      ['with past sessions', { date: '2020-01-04T00:00:00.000Z' }]
    ])('needs no question %s', (_, workout, isTemplate) => {
      const { draftPlan, blockToRemove } = removal(workout, isTemplate)
      expect([blockToRemove.value, draftPlan.value.blocks.length]).toEqual([null, 0])
    })
  })
  describe('what a save says about removed sessions (CW-1630)', () => {
    const open = { dayIndex: 0, date: '2999-01-04T00:00:00.000Z', managedBy: 'COACH_WATTS' }
    const start = (...workouts: object[]) => {
      const architect = usePlanArchitect('plan-123')
      const { value: draft } = architect.draftPlan
      draft.isTemplate = false
      Object.assign(draft.blocks[0].weeks[0], {
        volumeTargetMinutes: 300,
        tssTarget: 250,
        workouts
      })
      const sent = async () => {
        await architect.savePlan()
        const { removedWorkoutIds, removedGeneratedIds } = vi
          .mocked(globalThis.$fetch as any)
          .mock.calls.findLast(([url]: any) => url.endsWith('/architect'))![1].body
        return [removedWorkoutIds, removedGeneratedIds]
      }
      return { ...architect, week: draft.blocks[0].weeks[0], sent }
    }

    it('names a session removed by itself, but not one that went with a new block', async () => {
      const own = { ...open, managedBy: 'USER' }
      const architect = start({ ...own, id: 'moved' }, { ...own, id: 'gone' }, { ...open, id: 'g' })
      architect.addBlock()
      const added = architect.draftPlan.value.blocks[1]
      architect.moveWorkout('week-1', 'moved', added.weeks[0].id, 1)
      architect.moveWorkout('week-1', 'g', added.weeks[0].id, 2)
      architect.removeWorkout('week-1', 'gone')
      architect.addWorkout('week-1', 3)
      architect.removeWorkout('week-1', architect.week.workouts[0].id)
      architect.requestBlockRemoval(added.id)
      architect.confirmBlockRemoval()
      expect(await architect.sent()).toEqual([['gone'], ['g']])
      expect(architect.hasUnsavedChanges.value).toBe(false)
    })

    it('asks before a week off, which then takes only its open generated sessions along', async () => {
      const architect = start(
        { ...open, id: 'g' },
        { ...open, id: 'skipped', completionStatus: 'SKIPPED' },
        { ...open, id: 'own', managedBy: 'USER' }
      )
      const { week, updateWeekTarget, weekToTurnOff } = architect
      updateWeekTarget('week-1', 'volumeTargetMinutes', 0)
      architect.cancelWeekOff()
      expect([week.volumeTargetMinutes, week.workouts.length]).toEqual([300, 3])

      updateWeekTarget('week-1', 'volumeTargetMinutes', 0)
      expect(weekToTurnOff.value).not.toBeNull()
      architect.confirmWeekOff()
      expect([week.volumeTargetMinutes, week.tssTarget]).toEqual([0, 0])
      expect(week.workouts.map(({ id }: any) => id)).toEqual(['skipped', 'own'])
      expect(await architect.sent()).toEqual([[], ['g']])
    })

    it('brings the sessions of a week off back when it is trained after all (CW-1633)', async () => {
      const architect = start({ ...open, id: 'g' }, { ...open, id: 'own', managedBy: 'USER' })
      const { updateWeekTarget, confirmWeekOff, hasUnsavedChanges } = architect
      const week = () => architect.draftPlan.value.blocks[0].weeks[0]
      const ids = () => week().workouts.map(({ id }: any) => id)
      await architect.savePlan()
      const turnOff = () => {
        updateWeekTarget('week-1', 'volumeTargetMinutes', 0)
        confirmWeekOff()
      }

      turnOff()
      expect(ids()).toEqual(['own'])
      // By its hours in the table, then the load
      updateWeekTarget('week-1', 'volumeTargetMinutes', 300)
      updateWeekTarget('week-1', 'tssTarget', 250)
      expect(ids()).toEqual(['g', 'own'])
      expect(hasUnsavedChanges.value).toBe(false)

      // A restored session is edited like any other, and is back as edited after another week off
      architect.openWorkoutEditor('week-1', 0, week().workouts[0])
      architect.editingWorkout.value.title = 'Edited'
      architect.applyWorkoutEditor()
      turnOff()
      architect.openWeekEditor('block-1', week())
      Object.assign(architect.editingWeek.value, { volumeTargetMinutes: 240, tssTarget: 200 })
      architect.applyWeekEditor()
      expect(week().workouts[0]).toMatchObject({ id: 'g', title: 'Edited' })
      expect(await architect.sent()).toEqual([[], []])

      turnOff()
      expect(await architect.sent()).toEqual([[], ['g']])
      updateWeekTarget('week-1', 'volumeTargetMinutes', 300)
      expect(ids()).toEqual(['own'])
    })

    it('adds a session again that was restored while its removal was saved (CW-1633)', async () => {
      const architect = start({ ...open, id: 'g', title: 'Ride' })
      architect.updateWeekTarget('week-1', 'volumeTargetMinutes', 0)
      architect.confirmWeekOff()
      const saving = architect.savePlan()
      architect.updateWeekTarget('week-1', 'volumeTargetMinutes', 300)
      await saving
      const [session] = architect.draftPlan.value.blocks[0].weeks[0].workouts
      expect(session).toMatchObject({ id: expect.stringMatching(/^temp-/), title: 'Ride' })
      expect(architect.hasUnsavedChanges.value).toBe(true)
    })

    it('keeps the week editor open until a week off is confirmed', () => {
      const architect = start({ ...open, id: 'g' })
      architect.openWeekEditor('block-1', architect.week)
      Object.assign(architect.editingWeek.value, { volumeTargetMinutes: 0, focus: 'Holiday' })
      architect.applyWeekEditor()
      expect([architect.isWeekEditorOpen.value, architect.week.focus]).toEqual([true, null])
      architect.confirmWeekOff()
      expect([architect.isWeekEditorOpen.value, architect.week.focus]).toEqual([false, 'Holiday'])
    })

    it('needs no question for a week off in a library plan', () => {
      const architect = start({ ...open, id: 'g' })
      architect.draftPlan.value.isTemplate = true
      architect.updateWeekTarget('week-1', 'volumeTargetMinutes', 0)
      expect([architect.weekToTurnOff.value, architect.week.volumeTargetMinutes]).toEqual([null, 0])
      expect(architect.week.workouts).toHaveLength(1)
    })
  })
  it('keeps what the save made of the weeks when publishing fails after it', async () => {
    const { draftPlan, savePlan, hasUnsavedChanges } = usePlanArchitect('plan-123')
    const { visibility, accessState } = draftPlan.value
    const adjusted = { isRecovery: true, volumeTargetMinutes: 180, tssTarget: 150 }
    vi.mocked(globalThis.$fetch).mockResolvedValue({ adjustedWeeks: { 'week-1': adjusted } } as any)
    Object.assign(draftPlan.value.blocks[0].weeks[0], { volumeTargetMinutes: 300, tssTarget: 250 })
    Object.assign(draftPlan.value, { visibility: 'PUBLIC', accessState: 'FREE' })
    await savePlan()
    expect(draftPlan.value.blocks[0].weeks[0]).toMatchObject(adjusted)
    // Nothing else is left to save
    Object.assign(draftPlan.value, { visibility, accessState })
    expect(hasUnsavedChanges.value).toBe(false)
  })
  it('initializes plan architect state and normalizes plan response', () => {
    const { draftPlan, loading, viewMode } = usePlanArchitect('plan-123')

    expect(draftPlan.value).not.toBeNull()
    expect(draftPlan.value.title).toBe('Marathon Base Plan')
    expect(loading.value).toBe(false)
    expect(viewMode.value).toBe('board')
  })

  it.each([
    ['hours lowered to 0', { volumeTargetMinutes: 0 }, 0],
    ['a load entered with 0 hours', { volumeTargetMinutes: 0, tssTarget: 300 }, 300]
  ])('handles %s in the week editor (CW-1381)', (_name, edit, tssTarget) => {
    const { draftPlan, openWeekEditor, editingWeek, applyWeekEditor } = usePlanArchitect('plan-123')
    const week = draftPlan.value.blocks[0].weeks[0]
    Object.assign(week, { volumeTargetMinutes: 240, tssTarget: 150 })

    openWeekEditor('block-1', week)
    Object.assign(editingWeek.value, edit)
    applyWeekEditor()

    expect(week).toMatchObject({ volumeTargetMinutes: 0, tssTarget })
  })

  it('names new items in the language of the page (CW-1176)', () => {
    const { draftPlan, addBlock } = usePlanArchitect('plan-123')

    addBlock()

    expect(draftPlan.value.blocks.at(-1).name).toBe('architect_default_block')
  })

  it('keeps an explicit zero TSS on a new workout and defaults a missing one', () => {
    const { draftPlan, addWorkoutFromTemplate } = usePlanArchitect('plan-123')

    addWorkoutFromTemplate('week-1', 0, { title: 'Walk', durationSec: 1200, tss: 0 })
    addWorkoutFromTemplate('week-1', 1, { title: 'Spin', durationSec: 1200, tss: null })

    expect(draftPlan.value.blocks[0].weeks[0].workouts.map((w: any) => w.tss)).toEqual([0, 20])
  })

  it('fits the targets of a session to its new sport (CW-1618)', () => {
    const { draftPlan, openWorkoutEditor, editingWorkout, applyWorkoutEditor } =
      usePlanArchitect('plan-123')
    const structuredWorkout = { steps: [{ durationSeconds: 1800, power: { value: 0.8 } }] }
    const workout = { id: 'w1', title: 'Ride', type: 'Ride', durationSec: 1800, structuredWorkout }
    draftPlan.value.blocks[0].weeks[0].workouts = [workout]

    openWorkoutEditor('week-1', 0, workout)
    editingWorkout.value.type = 'Swim'
    applyWorkoutEditor()

    const [step] = draftPlan.value.blocks[0].weeks[0].workouts[0].structuredWorkout.steps
    expect(step).toMatchObject({ durationSeconds: 1800, pace: { value: 0.8, units: 'Pace' } })
    expect(step.power).toBeUndefined()
  })

  it('keeps distances and the duration between two kinds of ride (CW-1618)', () => {
    const { draftPlan, openWorkoutEditor, editingWorkout, applyWorkoutEditor } =
      usePlanArchitect('plan-123')
    const structuredWorkout = { steps: [{ durationSeconds: 600 }, { distance: 40000 }] }
    const workout = { id: 'w1', title: 'Ride', type: 'Ride', durationSec: 5400, structuredWorkout }
    draftPlan.value.blocks[0].weeks[0].workouts = [workout]
    const changeTo = (type: string) => {
      openWorkoutEditor('week-1', 0, draftPlan.value.blocks[0].weeks[0].workouts[0])
      editingWorkout.value.type = type
      applyWorkoutEditor()
      return draftPlan.value.blocks[0].weeks[0].workouts[0]
    }

    expect(changeTo('GravelRide')).toMatchObject({ durationSec: 5400, structuredWorkout })
    const rowing = changeTo('Rowing')
    expect(rowing.structuredWorkout.steps[1].distance).toBeUndefined()
    expect(rowing.durationSec).toBe(600 + rowing.structuredWorkout.steps[1].durationSeconds)
  })

  it('keeps a duration of zero and defaults a missing one', () => {
    const { draftPlan, addWorkoutFromTemplate } = usePlanArchitect('plan-123')

    addWorkoutFromTemplate('week-1', 0, { title: 'Rest walk', durationSec: 0 })
    addWorkoutFromTemplate('week-1', 1, { title: 'Spin' })

    const [zero, missing] = draftPlan.value.blocks[0].weeks[0].workouts
    expect([zero.durationSec, missing.durationSec]).toEqual([0, 1800])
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

// Stands in for the architect and publication endpoints plus the plan refresh
function fakeServer() {
  let nextId = 0
  const server = {
    plan: {
      id: 'plan-123',
      name: 'Plan',
      visibility: 'PUBLIC',
      accessState: 'RESTRICTED',
      primarySport: 'RUNNING',
      skillLevel: 'BEGINNER',
      publicDescription: 'Base weeks',
      sampleWeeks: [] as { weekId: string }[],
      blocks: [
        {
          id: 'block-1',
          order: 1,
          weeks: [{ id: 'week-1', weekNumber: 1, workouts: [] as any[] }]
        }
      ]
    } as any,
    created: [] as string[],
    architectBodies: [] as any[],
    publicationBodies: [] as any[],
    failArchitect: false,
    failPublication: false,
    duringSave: null as null | (() => void)
  }

  const persist = (row: any, idMap: Record<string, string>) => {
    if (row.id && !row.id.startsWith('temp-')) return row.id
    const id = `db-${++nextId}`
    server.created.push(id)
    if (row.id) idMap[row.id] = id
    return id
  }

  const fetchMock = vi.fn(async (url: string, options?: any) => {
    if (options?.method !== 'PATCH') return []
    const body = structuredClone(options.body)

    if (url.endsWith('/architect')) {
      server.architectBodies.push(body)
      server.duringSave?.()
      server.duringSave = null
      if (server.failArchitect) throw new Error('architect down')
      if (body.revision !== server.plan.revision) {
        throw Object.assign(new Error('changed'), { statusCode: 409 })
      }
      server.plan.revision = `revision-${server.architectBodies.length}`
      const idMap: Record<string, string> = {}
      server.plan.name = body.name
      server.plan.blocks = body.blocks.map((block: any) => ({
        ...block,
        id: persist(block, idMap),
        weeks: block.weeks.map((week: any) => ({
          ...week,
          id: persist(week, idMap),
          workouts: week.workouts.map((workout: any) => ({
            ...workout,
            id: persist(workout, idMap)
          }))
        }))
      }))
      return { success: true, idMap, revision: server.plan.revision }
    }

    server.publicationBodies.push(body)
    const weekIds = server.plan.blocks.flatMap((b: any) => b.weeks.map((w: any) => w.id))
    const sampleWeekIds = body.sampleWeekIds.filter((id: string) => weekIds.includes(id))
    if (server.failPublication || sampleWeekIds.length === 0) throw new Error('publication failed')
    server.plan.sampleWeeks = sampleWeekIds.map((weekId: string) => ({ weekId }))
    return { success: true, sampleWeekIds }
  })

  vi.stubGlobal('$fetch', fetchMock)
  api.refresh.mockImplementation(async () => {
    api.response.value = structuredClone(server.plan)
  })
  return server
}

describe('usePlanArchitect saving new items', () => {
  let server: ReturnType<typeof fakeServer>
  let architect: ReturnType<typeof usePlanArchitect>

  beforeEach(async () => {
    vi.clearAllMocks()
    server = fakeServer()
    architect = usePlanArchitect('plan-123')
    api.response.value = structuredClone(server.plan)
    await nextTick()
  })

  const weeks = () => architect.draftPlan.value.blocks[0].weeks

  function insertWeekWithWorkout() {
    architect.addWeekToBlock('block-1')
    architect.addWorkout(weeks()[1].id, 0)
  }

  async function save() {
    await architect.savePlan()
    await nextTick()
  }

  it('saves structure without republishing a legacy public plan with private access', async () => {
    Object.assign(server.plan, { visibility: 'PUBLIC', accessState: 'PRIVATE' })
    api.response.value = structuredClone(server.plan)
    await nextTick()
    architect.draftPlan.value.name = 'New title'
    await save()
    expect(server.architectBodies[0].name).toBe('New title')
    expect(server.publicationBodies).toHaveLength(0)
    expect(architect.hasUnsavedChanges.value).toBe(false)
  })
  it('reuses persisted IDs on a second save instead of recreating rows', async () => {
    architect.draftPlan.value.sampleWeekIds = ['week-1']
    insertWeekWithWorkout()
    await save()

    const weekId = weeks()[1].id
    const workoutId = weeks()[1].workouts[0].id
    expect([weekId, workoutId]).toEqual(['db-1', 'db-2'])
    expect(architect.hasUnsavedChanges.value).toBe(false)

    architect.draftPlan.value.name = 'Renamed'
    await save()

    const sentWeek = server.architectBodies[1].blocks[0].weeks[1]
    expect([sentWeek.id, sentWeek.workouts[0].id]).toEqual([weekId, workoutId])
    expect(server.created).toEqual(['db-1', 'db-2'])
  })

  it('replaces the temporary IDs of a new block and its weeks', async () => {
    architect.draftPlan.value.sampleWeekIds = ['week-1']
    architect.addBlock()
    await save()
    await save()

    expect(server.created).toHaveLength(5)
    expect(JSON.stringify(architect.draftPlan.value)).not.toContain('temp-')
  })

  it.each([
    ['the only sample', []],
    ['a sample next to a saved week', ['week-1']]
  ])('publishes a new week as %s in one save', async (_label, existing) => {
    architect.addWeekToBlock('block-1')
    architect.draftPlan.value.sampleWeekIds = [...existing, weeks()[1].id]

    await save()

    expect(server.publicationBodies[0].sampleWeekIds).toEqual([...existing, 'db-1'])
    expect(architect.draftPlan.value.sampleWeekIds).toEqual([...existing, 'db-1'])
    expect(architect.hasUnsavedChanges.value).toBe(false)
  })

  it('keeps publication changes unsaved when publication fails, and retries cleanly', async () => {
    architect.addWeekToBlock('block-1')
    architect.draftPlan.value.sampleWeekIds = [weeks()[1].id]
    server.failPublication = true

    await save()

    expect(api.refresh).not.toHaveBeenCalled()
    expect(weeks()[1].id).toBe('db-1')
    expect(architect.draftPlan.value.sampleWeekIds).toEqual(['db-1'])
    expect(architect.hasUnsavedChanges.value).toBe(true)

    server.failPublication = false
    await save()

    expect(server.created).toEqual(['db-1'])
    expect(architect.hasUnsavedChanges.value).toBe(false)
  })

  it('marks only the architecture saved when publication fails', async () => {
    architect.addWeekToBlock('block-1')
    server.failPublication = true

    await save()

    // Publication is unchanged, so the committed week leaves nothing unsaved
    expect(architect.hasUnsavedChanges.value).toBe(false)
  })

  it('leaves everything unsaved when the architect request fails', async () => {
    insertWeekWithWorkout()
    server.failArchitect = true

    await save()

    expect(weeks()[1].id).toMatch(/^temp-week-/)
    expect(server.publicationBodies).toEqual([])
    expect(architect.hasUnsavedChanges.value).toBe(true)
  })

  it('repeats a save without an answer as it was, and then saves the later edits (CW-1446)', async () => {
    insertWeekWithWorkout()
    const tempWeekId = weeks()[1].id
    server.failArchitect = true
    await save()
    architect.draftPlan.value.name = 'Edited after the failure'

    server.failArchitect = false
    await save()

    const [first, repeated, later] = server.architectBodies
    expect(repeated).toEqual(first)
    expect(first.blocks[0].weeks[1].id).toBe(tempWeekId)
    expect(later).toMatchObject({ name: 'Edited after the failure', revision: 'revision-2' })
    expect(later.blocks[0].weeks[1].id).toBe('db-1')
    expect(server.created).toEqual(['db-1', 'db-2'])
    expect(architect.hasUnsavedChanges.value).toBe(false)

    architect.draftPlan.value.name = 'Third name'
    await save()
    expect(server.architectBodies).toHaveLength(4)
  })

  it('repeats nothing that the server refused, and sends one save at a time (CW-1446)', async () => {
    server.plan.revision = 'other tab'
    architect.draftPlan.value.name = 'Refused'
    await Promise.all([save(), save()])
    expect(server.architectBodies).toHaveLength(1)

    architect.draftPlan.value.name = 'Next'
    await save()
    expect(server.architectBodies.map((body) => body.name)).toEqual(['Refused', 'Next'])
  })

  it('keeps the edits of an older editor, and never saves them over the newer plan (CW-1441)', async () => {
    server.plan.revision = 'loaded'
    api.response.value = structuredClone(server.plan)
    await nextTick()
    architect.draftPlan.value.name = 'My name'
    server.plan.revision = 'other tab'

    await save()
    // Also not after a response with the newer plan, which the draft does not take over
    api.response.value = structuredClone(server.plan)
    await nextTick()
    await save()

    expect(server.architectBodies.map((body) => body.revision)).toEqual(['loaded', 'loaded'])
    expect(architect.draftPlan.value.name).toBe('My name')
    expect(architect.hasUnsavedChanges.value).toBe(true)
    expect(server.plan.name).not.toBe('My name')
  })

  it('keeps the draft when the refresh fails', async () => {
    architect.draftPlan.value.sampleWeekIds = ['week-1']
    insertWeekWithWorkout()
    // useFetch empties its data when a refresh errors
    api.refresh.mockImplementation(async () => {
      api.response.value = undefined
    })

    await save()

    expect(weeks().map((week: any) => week.id)).toEqual(['week-1', 'db-1'])
    expect(architect.hasUnsavedChanges.value).toBe(false)
  })

  it('adopts the refreshed plan when nothing changed during the save', async () => {
    architect.draftPlan.value.sampleWeekIds = ['week-1']
    insertWeekWithWorkout()
    api.refresh.mockImplementation(async () => {
      const plan = structuredClone(server.plan)
      plan.blocks[0].weeks[1].workouts[0].title = 'Server title'
      api.response.value = plan
    })

    await save()

    expect(weeks()[1].workouts[0].title).toBe('Server title')
    expect(architect.hasUnsavedChanges.value).toBe(false)
  })

  it('keeps edits made during the save and saves them next time', async () => {
    architect.draftPlan.value.sampleWeekIds = ['week-1']
    insertWeekWithWorkout()
    server.duringSave = () => {
      architect.draftPlan.value.name = 'Edited while saving'
      weeks()[1].workouts[0].title = 'Retitled while saving'
      architect.addWorkout(weeks()[1].id, 2)
    }

    await save()

    expect(architect.draftPlan.value.name).toBe('Edited while saving')
    expect(weeks()[1].id).toBe('db-1')
    expect(weeks()[1].workouts.map((w: any) => w.id)).toEqual([
      'db-2',
      expect.stringMatching(/^temp-workout-/)
    ])
    expect(architect.hasUnsavedChanges.value).toBe(true)

    await save()

    expect(server.created).toEqual(['db-1', 'db-2', 'db-3'])
    expect(server.plan.name).toBe('Edited while saving')
    expect(server.plan.blocks[0].weeks[1].workouts[0].title).toBe('Retitled while saving')
    expect(architect.hasUnsavedChanges.value).toBe(false)
  })

  it('moves selections and open editors over to the persisted IDs', async () => {
    architect.draftPlan.value.sampleWeekIds = ['week-1']
    insertWeekWithWorkout()
    const week = weeks()[1]
    architect.activeWeekId.value = week.id
    architect.selectedChartWeekId.value = week.id
    server.duringSave = () => architect.openWorkoutEditor(week.id, 0, week.workouts[0])

    await save()

    expect(architect.activeWeekId.value).toBe('db-1')
    expect(architect.selectedChartWeekId.value).toBe('db-1')
    expect(architect.editingWorkoutTarget.value).toEqual({ weekId: 'db-1', workoutId: 'db-2' })

    architect.cancelWorkoutEditor()
    expect(weeks()[1].workouts[0].id).toBe('db-2')
  })

  it('sends a workout moved to another week under its saved ID', async () => {
    architect.draftPlan.value.sampleWeekIds = ['week-1']
    insertWeekWithWorkout()
    await save()

    architect.moveWorkout('db-1', 'db-2', 'week-1', 3)
    await save()

    const [first, second] = server.architectBodies[1].blocks[0].weeks
    expect(first.workouts).toMatchObject([{ id: 'db-2', dayIndex: 3, weekIndex: 1 }])
    expect(second.workouts).toEqual([])
    expect(server.created).toEqual(['db-1', 'db-2'])
  })

  it('keeps edits to one library insertion out of the other copies', () => {
    const template = {
      title: 'Intervals',
      structuredWorkout: { steps: [{ reps: 2, steps: [{ name: 'Hard' }] }] }
    }
    const first = architect.addWorkoutFromTemplate('week-1', 0, template)!
    const second = architect.addWorkoutFromTemplate('week-1', 1, template)!
    first.structuredWorkout.steps[0].steps[0].name = 'Easy'
    expect(second.structuredWorkout.steps[0].steps[0].name).toBe('Hard')
    expect(template.structuredWorkout.steps[0]!.steps[0]!.name).toBe('Hard')
  })

  it('names the library session of an added workout, but not in a copied week', async () => {
    architect.addWorkoutFromTemplate('week-1', 0, { id: 'template-1', title: 'Intervals' })
    architect.duplicateWeek('block-1', 'week-1')
    await save()

    const sent = server.architectBodies[0].blocks[0].weeks.map((week: any) => week.workouts)
    expect(sent.map((workouts: any[]) => workouts.at(-1).libraryTemplateId)).toEqual([
      'template-1',
      undefined
    ])
  })

  it('keeps the start time and fueling of a copied workout, which is unfinished (CW-1425)', async () => {
    weeks()[0].workouts.push({
      id: 'done',
      dayIndex: 0,
      title: 'Evening ride',
      startTime: '18:00',
      fuelingStrategy: 'HIGH_CARB',
      completed: true,
      completionStatus: 'COMPLETED'
    })
    architect.duplicateWeek('block-1', 'week-1')

    const copy = weeks()[1].workouts.find((w: any) => w.title === 'Evening ride')
    expect(copy).toMatchObject({ completed: false, completionStatus: 'PENDING' })
    await save()
    const sent = server.architectBodies[0].blocks[0].weeks[1].workouts
    expect(sent.find((w: any) => w.title === 'Evening ride')).toMatchObject({
      startTime: '18:00',
      fuelingStrategy: 'HIGH_CARB'
    })
  })

  it('keeps the recovery mark, distance and intensity of a copied week (CW-1505)', async () => {
    weeks()[0].isRecovery = true
    weeks()[0].workouts.push({
      id: 'run',
      dayIndex: 0,
      title: 'Long run',
      type: 'Run',
      distanceMeters: 15000,
      workIntensity: 0.65
    })

    architect.duplicateWeek('block-1', 'week-1')
    await save()

    const copy = server.architectBodies[0].blocks[0].weeks[1]
    expect(copy.isRecovery).toBe(true)
    expect(copy.workouts.find((w: any) => w.title === 'Long run')).toMatchObject({
      distanceMeters: 15000,
      workIntensity: 0.65
    })
  })

  it.each([
    ['WeightTraining', 'Ride', { exercises: [{ name: 'Squat' }] }],
    ['Ride', 'WeightTraining', { steps: [{ name: 'Warmup' }] }]
  ])('asks before a change from %s to %s drops the structure (CW-1505)', (from, to, structure) => {
    weeks()[0].workouts.push({
      id: 'session',
      dayIndex: 0,
      title: 'Session',
      type: from,
      durationSec: 3600,
      structuredWorkout: structure
    })
    const session = () => weeks()[0].workouts.find((w: any) => w.id === 'session')
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    vi.stubGlobal('confirm', confirm)

    architect.openWorkoutEditor('week-1', 0, session())
    architect.editingWorkout.value.type = to
    architect.applyWorkoutEditor()
    expect(session()).toMatchObject({ type: from, structuredWorkout: structure })
    expect(architect.isWorkoutEditorOpen.value).toBe(true)

    architect.applyWorkoutEditor()
    expect(session()).toMatchObject({ type: to, structuredWorkout: null })
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['Workout', { type: 'Run' }, 15000],
    ['Run', { type: 'Ride' }, null],
    ['Run', { durationMinutes: 30 }, null]
  ])(
    'keeps the distance of a new %s changed to %o only when it fits (CW-1505)',
    (type, edit, distance) => {
      weeks()[0].workouts.push({
        id: 'temp-copy',
        dayIndex: 0,
        title: 'Copy',
        type,
        durationSec: 3600,
        distanceMeters: 15000,
        structuredWorkout: { steps: [{ name: 'Easy', durationSeconds: 3600 }] }
      })
      const copy = () => weeks()[0].workouts.find((w: any) => w.id === 'temp-copy')

      architect.openWorkoutEditor('week-1', 0, copy())
      Object.assign(architect.editingWorkout.value, edit)
      architect.applyWorkoutEditor()

      expect(copy().distanceMeters).toBe(distance)
    }
  )

  it('tells a workout without a load from one with a load of zero (CW-1460)', async () => {
    weeks()[0].workouts.push(
      { id: 'none', dayIndex: 0, title: 'None', type: 'Ride', durationSec: 3600, tss: null },
      { id: 'zero', dayIndex: 1, title: 'Zero', type: 'Ride', durationSec: 3600, tss: 0 }
    )
    architect.openWorkoutEditor('week-1', 0, weeks()[0].workouts[0])
    architect.editingWorkout.value.title = 'Renamed'
    architect.applyWorkoutEditor()
    await save()

    const sent = server.architectBodies[0].blocks[0].weeks[0].workouts
    expect(sent.map((workout: any) => [workout.title, workout.tss])).toEqual([
      ['Renamed', null],
      ['Zero', 0]
    ])
  })

  it('sends a session with steps and no load of its own as null, and an entered zero as 0', async () => {
    const steps = { steps: [{ durationSeconds: 600 }] }
    architect.addWorkoutFromTemplate('week-1', 0, { title: 'Unset', structuredWorkout: steps })
    architect.addWorkoutFromTemplate('week-1', 1, {
      title: 'Legacy',
      tss: 0,
      structuredWorkout: steps
    })
    architect.addWorkoutFromTemplate('week-1', 2, {
      title: 'Entered',
      tss: 0,
      structuredWorkout: { ...steps, isLoadHandSet: true }
    })
    await save()

    const [body] = server.architectBodies
    expect(body.sendsNullLoads).toBe(true)
    expect(body.blocks[0].weeks[0].workouts.map((workout: any) => workout.tss)).toEqual([
      null,
      null,
      0
    ])
  })

  it('does not make the 0 of an old session without a load an entered one in its copies', async () => {
    const structuredWorkout = { steps: [{ durationSeconds: 600 }] }
    const old = { id: 'old', dayIndex: 0, title: 'Old', type: 'Ride', tss: 0, structuredWorkout }
    const plan = structuredClone(server.plan)
    plan.blocks[0].weeks[0].workouts = [old]
    api.response.value = plan
    await nextTick()
    architect.duplicateWeek('block-1', 'week-1')
    await save()

    const sent = server.architectBodies[0].blocks[0].weeks.map((week: any) => week.workouts[0].tss)
    expect(sent).toEqual([0, null])

    vi.mocked(globalThis.$fetch).mockClear()
    await architect.copyWorkoutToLibrary(weeks()[0].workouts[0])
    const [, request] = vi.mocked(globalThis.$fetch).mock.calls[0]! as any[]
    expect(request.body.tss).toBeUndefined()
  })

  it('retries a library copy without duplicating it or conflating two sessions', async () => {
    const ids: string[] = []
    vi.mocked(globalThis.$fetch).mockImplementation((async (url: string, opts: any) => {
      if (url === '/api/library/workouts' && opts?.method === 'POST') {
        ids.push(opts.body.creationId)
        throw new Error('offline')
      }
      return []
    }) as any)
    for (const id of ['a', 'b', 'a'])
      await architect.copyWorkoutToLibrary({ id, type: 'Ride', title: 'Ride' })
    expect(ids[0]).toBeTruthy()
    expect(ids[1]).not.toBe(ids[0])
    expect(ids[2]).toBe(ids[0])
  })

  it('puts the copy after the weeks of an active plan that have begun (CW-1425)', () => {
    const plan = architect.draftPlan.value
    plan.isTemplate = false
    plan.blocks[0].weeks = [
      { id: 'past', weekNumber: 1, startDate: '2020-01-06T00:00:00.000Z', workouts: [] },
      { id: 'begun', weekNumber: 2, startDate: '2020-01-13T00:00:00.000Z', workouts: [] },
      { id: 'ahead', weekNumber: 3, startDate: '2999-01-07T00:00:00.000Z', workouts: [] }
    ]

    architect.duplicateWeek('block-1', 'past')

    expect(weeks().map((week: any) => week.id)).toEqual([
      'past',
      'begun',
      expect.stringMatching(/^temp-week-/),
      'ahead'
    ])
    expect(weeks()[2].startDate).toBeUndefined()
  })

  describe('another duration in the workout editor (CW-1425)', () => {
    const edit = (changes: any, durationSec = 3600) => {
      const workout = architect.addWorkoutFromTemplate('week-1', 0, {
        title: 'Intervals',
        durationSec,
        tss: 60,
        structuredWorkout: {
          steps: [
            { durationSeconds: 600 },
            { reps: 4, steps: [{ durationSeconds: 300 }, { durationSeconds: 300 }] },
            { durationSeconds: durationSec - 3000 }
          ]
        }
      })
      architect.openWorkoutEditor('week-1', 0, workout)
      Object.assign(architect.editingWorkout.value, changes)
      architect.applyWorkoutEditor()
      return weeks()[0].workouts.find((entry: any) => entry.id === workout!.id)
    }

    it('scales the steps and the load', () => {
      const workout = edit({ durationMinutes: 30 })
      expect(workout).toMatchObject({ durationSec: 1800, tss: 30 })
      const [warmup, set, cooldown] = workout.structuredWorkout.steps
      expect(warmup.durationSeconds).toBe(300)
      expect(set).toMatchObject({ reps: 4, steps: [{ durationSeconds: 150 }, {}] })
      expect(cooldown.durationSeconds).toBe(300)
    })

    it('keeps a load entered in the same edit', () => {
      expect(edit({ durationMinutes: 30, tss: 45 }).tss).toBe(45)
    })

    it.each([
      ['follows the length when it was calculated', 40, {}, 20],
      ['stays when somebody chose it', 55, {}, 55],
      ['is the one entered in the same edit', 40, { tss: 35 }, 35]
    ])('the load of a strength session %s (CW-1461)', (_name, tss, changes, expected) => {
      const structuredWorkout = { blocks: [{ steps: [{ name: 'Squat', sets: 3 }] }] }
      const workout = architect.addWorkoutFromTemplate('week-1', 0, {
        title: 'Gym',
        durationSec: 3600,
        tss,
        structuredWorkout
      })
      architect.openWorkoutEditor('week-1', 0, workout)
      Object.assign(architect.editingWorkout.value, { durationMinutes: 30, ...changes })
      architect.applyWorkoutEditor()
      expect(weeks()[0].workouts.find((entry: any) => entry.id === workout!.id)).toMatchObject({
        durationSec: 1800,
        tss: expected
      })
    })

    it('changes nothing but the title for a new title, also with odd seconds', () => {
      const workout = edit({ title: 'Renamed' }, 3630)
      expect(workout).toMatchObject({ title: 'Renamed', durationSec: 3630, tss: 60 })
      expect(workout.structuredWorkout.steps[2].durationSeconds).toBe(630)
    })
  })

  it('copies a workout to the library once per click, from both entry points (CW-1425)', async () => {
    let answer!: (value: unknown) => void
    const posts: any[] = []
    vi.stubGlobal(
      '$fetch',
      vi.fn((_url: string, options: any) => {
        if (options?.method !== 'POST') return Promise.resolve([])
        posts.push(options.body)
        return new Promise((resolve) => (answer = resolve))
      })
    )
    const workout = architect.addWorkout('week-1', 0)
    architect.openWorkoutEditor('week-1', 0, workout)

    const first = architect.copyWorkoutToLibrary(workout)
    void architect.copyWorkoutToLibrary(workout)
    void architect.saveEditingWorkoutToLibrary()
    expect(posts).toHaveLength(1)
    expect(architect.copyingWorkoutIds.value).toEqual([workout!.id])

    answer({})
    await first
    expect(architect.copyingWorkoutIds.value).toEqual([])
  })

  describe('copying draft items', () => {
    // The spread leaves a reactive structuredWorkout inside a plain workout, as renumberPlan does
    beforeEach(() => {
      architect.addWorkoutFromTemplate('week-1', 0, {
        title: 'Intervals',
        structuredWorkout: { steps: [{ name: 'Warmup' }] }
      })
      architect.renumberPlan()
    })

    it('duplicates a week with independent workouts', () => {
      architect.duplicateWeek('block-1', 'week-1')

      const [source, copy] = weeks()
      expect(copy.id).toMatch(/^temp-week-/)
      expect(copy.workouts[0].id).not.toBe(source.workouts[0].id)
      expect(copy.workouts[0].structuredWorkout).toEqual({ steps: [{ name: 'Warmup' }] })

      copy.workouts[0].structuredWorkout.steps[0].name = 'Changed'
      expect(source.workouts[0].structuredWorkout.steps[0].name).toBe('Warmup')
    })

    it.each([
      ['a draft workout', (workout: any) => workout],
      ['a plain copy with reactive parts', (workout: any) => ({ ...workout })]
    ])('opens %s in the editor and restores it on cancel', (_label, pass) => {
      const workout = weeks()[0].workouts[0]
      expect(isReactive(workout.structuredWorkout)).toBe(true)

      architect.openWorkoutEditor('week-1', 0, pass(workout))
      expect(architect.isWorkoutEditorOpen.value).toBe(true)

      workout.title = 'Changed'
      workout.structuredWorkout.steps[0].name = 'Changed'
      architect.cancelWorkoutEditor()

      expect(weeks()[0].workouts[0]).toMatchObject({
        title: 'Intervals',
        structuredWorkout: { steps: [{ name: 'Warmup' }] }
      })
    })
  })
})
