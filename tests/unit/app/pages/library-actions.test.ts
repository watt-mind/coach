// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import WorkoutDrawer from '../../../../app/components/plans/PlanArchitectWorkoutDrawer.vue'
import PlansPage from '../../../../app/pages/library/plans/index.vue'
import WorkoutsPage from '../../../../app/pages/library/workouts/index.vue'

const navigate = vi.hoisted(() => vi.fn())
mockNuxtImport('navigateTo', () => navigate)
mockNuxtImport('useLibrarySource', () => () => ({ source: ref('all'), options: ref([]) }))
const fetchMock = vi.hoisted(() => vi.fn())

const listRequest = vi.hoisted(() => vi.fn(async (_url: string, _options?: any) => []))
mockNuxtImport('useRequestFetch', () => () => listRequest)
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date('2026-07-31T00:00:00.000Z')
}))
vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  const { default: library } = await import('../../../../app/i18n/de/library.json')
  const { default: common } = await import('../../../../app/i18n/de/common.json')
  return {
    useTranslate: (namespace: string) => ({
      t: ref((key: string) =>
        namespace === 'library' && key === 'workouts_type_ride'
          ? library.workouts_type_ride
          : namespace === 'common' && key === 'sport_run'
            ? common.sport_run
            : namespace === 'common' && key === 'sport_hike'
              ? common.sport_hike
              : key
      )
    })
  }
})

async function mountPage(page: any) {
  const wrapper = await mountSuspended(page, { shallow: true })
  return wrapper.vm as any
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({})
  vi.stubGlobal('$fetch', fetchMock)
})

it('opens shared previews without copying them', async () => {
  const vm = await mountPage(PlansPage)
  const plan = { id: 'preview', isEditable: false, visibility: 'PUBLIC', accessState: 'RESTRICTED' }
  vm.editPlan(plan)
  expect
    .soft(fetchMock)
    .not.toHaveBeenCalledWith('/api/library/plans/preview/import', expect.anything())
  expect(navigate).toHaveBeenCalledWith('/library/plans/preview/overview')
  expect(vm.getPlanActions(plan).flat()).toHaveLength(0)
})

it('moves from the combined list using the selected plan owner', async () => {
  const vm = await mountPage(PlansPage)
  vm.plans = [{ id: 'p', ownerScope: 'coach', isEditable: true }]
  await vm.openMovePlansModal(['p'])
  vm.movePlansTargetScope = 'unfiled'
  await vm.moveSelectedPlans()
  expect(fetchMock).toHaveBeenCalledWith('/api/library/plans/bulk-move', {
    method: 'POST',
    timeout: 60_000,
    body: { planIds: ['p'], folderId: null, ownerScope: 'coach' }
  })
})

describe('library plan deletion (CW-1166)', () => {
  it('offers Delete on an editable plan only, and deletes after the confirmation', async () => {
    const vm = await mountPage(PlansPage)
    const labels = (plan: any) =>
      vm
        .getPlanActions(plan)
        .flat()
        .map((action: any) => action.label)

    expect(labels({ id: 'shared', isEditable: false })).not.toContain('library_plan_delete_title')

    const action = vm
      .getPlanActions({ id: 'plan-1', isEditable: true })
      .flat()
      .find((item: any) => item.label === 'library_plan_delete_title')
    action.onSelect()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/plans/plan-1', expect.anything())

    await vm.deletePlan()
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledWith('/api/plans/plan-1', {
      method: 'DELETE',
      timeout: 60_000
    })
  })
})

describe('library session scheduling (CW-1166)', () => {
  it('adds the session to the calendar on the chosen day', async () => {
    const vm = await mountPage(WorkoutsPage)

    vm.openUseSession({ id: 'template-1', title: 'Sweet Spot', type: 'Ride', durationSec: 3600 })
    expect(fetchMock).not.toHaveBeenCalledWith('/api/planned-workouts', expect.anything())

    await vm.scheduleSession()
    expect(fetchMock).toHaveBeenCalledWith('/api/planned-workouts', {
      method: 'POST',
      timeout: 60_000,
      body: expect.objectContaining({
        date: '2026-07-31',
        title: 'Sweet Spot',
        durationSec: 3600,
        libraryTemplateId: 'template-1'
      })
    })
  })
})

describe('library action strings (CW-1166)', () => {
  it('has every new key in every locale', () => {
    const dir = resolve(process.cwd(), 'app/i18n')
    const read = (locale: string) =>
      JSON.parse(readFileSync(resolve(dir, locale, 'common.json'), 'utf8'))
    const keys = Object.keys(read('en')).filter((key) => key.startsWith('library_'))

    expect(keys.length).toBeGreaterThan(0)
    for (const locale of readdirSync(dir)) {
      for (const key of keys) expect(read(locale)[key], `${locale}: ${key}`).toBeTruthy()
    }
  })
})

it('pages after searching across both workout collections', async () => {
  const vm = await mountPage(WorkoutsPage)
  vm.loadedTemplates = {
    coach: Array.from({ length: 50 }, (_, i) => ({ id: String(i), title: 'Ride ' + i })),
    athlete: [{ id: 'last', title: 'Unique' }]
  }
  await flushPromises()
  expect(vm.visibleGroups.flatMap((group: any) => group.items)).toHaveLength(24)
  vm.templatePage = 3
  expect(vm.visibleGroups.flatMap((group: any) => group.items)).toHaveLength(3)
  vm.searchQuery = 'Unique'
  await flushPromises()
  expect(vm.templatePage).toBe(1)
  expect(vm.visibleGroups[0].items[0].id).toBe('last')
})

it('keeps the page across refreshes and clamps after deletions', async () => {
  const vm = await mountPage(WorkoutsPage)
  async function refresh(count: number) {
    vm.loadedTemplates = {
      coach: Array.from({ length: count }, (_, i) => ({ id: String(i), title: 'Ride ' + i })),
      athlete: []
    }
    await flushPromises()
  }
  await refresh(51)
  vm.templatePage = 3
  await refresh(50)
  expect(vm.templatePage).toBe(3)
  await refresh(48)
  expect(vm.templatePage).toBe(2)
  vm.sortBy = 'title'
  await flushPromises()
  expect(vm.templatePage).toBe(1)
  vm.templatePage = 2
  await refresh(0)
  expect(vm.templatePage).toBe(1)
})

it('finds a workout by the German sport filter label or the saved type', async () => {
  const vm = await mountPage(WorkoutsPage)
  vm.loadedTemplates = {
    coach: [{ id: 'bike', title: 'Tempo', type: 'Cycling' }],
    athlete: [{ id: 'run', title: 'Tempo', type: 'Run' }]
  }
  for (const query of ['Radfahren', 'Cycling']) {
    vm.searchQuery = query
    await flushPromises()
    expect(
      vm.visibleGroups.flatMap((group: any) => group.items.map((item: any) => item.id))
    ).toEqual(['bike'])
  }
})

it('locks the submitted drawer draft until a failure permits editing again', async () => {
  const wrapper = await mountSuspended(WorkoutDrawer, {
    shallow: true,
    props: { open: true, librarySource: 'athlete', templates: [] },
    global: {
      stubs: {
        UiSaveModal: false,
        UModal: { template: '<div><slot name="body"/></div>' },
        UFormField: { template: '<div><slot/></div>' },
        UTextarea: { template: '<textarea/>' }
      }
    }
  })
  const vm = wrapper.vm as any
  vm.openCreateModal('note')
  vm.draftTemplate.title = 'Race'
  const request = Promise.withResolvers<never>()
  fetchMock.mockReturnValueOnce(request.promise)
  const sending = vm.createLibraryTemplate()
  await flushPromises()
  const locked = () => !!wrapper.get('textarea').element.closest('[inert]')
  expect(locked()).toBe(true)
  request.reject(new Error('offline'))
  await sending
  await flushPromises()
  expect(locked()).toBe(false)
})

it('reuses the creation id only for an unchanged drawer draft after a failure', async () => {
  const wrapper = await mountSuspended(WorkoutDrawer, {
    shallow: true,
    props: { open: true, librarySource: 'athlete', templates: [] }
  })
  const vm = wrapper.vm as any
  vm.openCreateModal('note')
  vm.draftTemplate.title = 'Race'
  fetchMock
    .mockClear()
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline'))
  await vm.createLibraryTemplate()
  await vm.createLibraryTemplate()
  vm.draftTemplate.description = 'New'
  await vm.createLibraryTemplate()
  const [first, retry, edited] = fetchMock.mock.calls
    .filter(([url]) => url === '/api/library/workouts')
    .map(([, request]) => request.body.creationId)
  expect(first).toBeTruthy()
  expect(retry).toBe(first)
  expect(edited).not.toBe(first)
})

it('searches by the translated sport shown on plan drawer templates', async () => {
  const wrapper = await mountSuspended(WorkoutDrawer, {
    shallow: true,
    props: {
      open: true,
      librarySource: 'all',
      templates: [{ id: 'run', title: 'Tempo', type: 'Run' }]
    }
  })
  const vm = wrapper.vm as any
  vm.localSearch = 'Laufen'
  expect(vm.filteredTemplates.map((item: any) => item.id)).toEqual(['run'])
})

it('finds a sport outside the four library filters by its translated name', async () => {
  const vm = await mountPage(WorkoutsPage)
  vm.loadedTemplates = { coach: [], athlete: [{ id: 'walk', title: 'Alpen', type: 'Hike' }] }
  vm.searchQuery = 'Wandern'
  await flushPromises()
  expect(vm.visibleGroups[0]?.items[0]?.id).toBe('walk')
})

it('creates one plan for a double tap on New Plan', async () => {
  const vm = await mountPage(PlansPage)
  fetchMock.mockClear()
  await Promise.all([vm.createNewPlanTemplate(), vm.createNewPlanTemplate()])
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/library/plans')).toHaveLength(1)
})

it.each([
  [
    'renaming',
    (vm: any) => {
      vm.openRenameFolder({ id: 'f1', name: 'Base' })
      vm.folderFormName = 'Winter'
      return vm.submitFolderForm()
    }
  ],
  ['moving', (vm: any) => vm.moveFolder({ folderId: 'f1', parentId: null })]
])('loads the plan cards again after %s a folder', async (_name, change) => {
  const request = vi.fn(async () => ({}))
  vi.stubGlobal('$fetch', request)
  const vm = await mountPage(PlansPage)
  await flushPromises()
  listRequest.mockClear()
  await change(vm)
  expect(listRequest.mock.calls.map(([url]) => url)).toContain('/api/library/plans')
})

describe('creating the same again after a lost answer (CW-1525)', () => {
  const sentIds = () =>
    fetchMock.mock.calls.flatMap(([, options]) => options?.body?.creationId ?? [])

  it('makes another blueprint once the saved one is on the list', async () => {
    const vm = await mountPage(PlansPage)
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await vm.createNewPlanTemplate()
    await vm.createNewPlanTemplate()
    vm.plans = [{ id: sentIds()[0] }]
    await flushPromises()
    await vm.createNewPlanTemplate()

    const [first, repeated, another] = sentIds()
    expect(repeated).toBe(first)
    expect(another).not.toBe(first)
  })

  it.each([
    ['plan', PlansPage],
    ['workout', WorkoutsPage]
  ])('makes another %s folder once the saved one is on the list', async (_name, page) => {
    const vm = await mountPage(page)
    await flushPromises()
    fetchMock.mockReset().mockRejectedValue(new TypeError('Failed to fetch'))
    vm.folderModalMode = 'create'
    vm.folderFormName = 'Base'
    await vm.submitFolderForm()
    await vm.submitFolderForm()
    vm.loadedFolders = [{ id: sentIds()[0], parentId: null }]
    await flushPromises()
    await vm.submitFolderForm()

    const [first, repeated, another] = sentIds()
    expect(repeated).toBe(first)
    expect(another).not.toBe(first)
  })
})

it.each([
  ['plan', PlansPage],
  ['workout', WorkoutsPage]
])('keeps a confirmed %s folder save separate from a failed list reload', async (kind, page) => {
  const vm = await mountPage(page)
  await flushPromises()
  const url = '/api/library/' + kind + '-folders'
  const saved = { id: 'new-folder', name: 'Spring', parentId: null, children: [] }
  fetchMock.mockClear().mockImplementation(async (path, options) => {
    if (path !== url) return []
    if (options.method === 'POST') return saved
    throw new Error('offline')
  })

  vm.openCreateFolder(null)
  vm.folderFormName = saved.name
  await vm.submitFolderForm()

  expect(vm.isFolderModalOpen).toBe(false)
  expect(vm.folderError).toBe('folders_load_failed')
  fetchMock.mockResolvedValue({ tree: [saved], flat: [saved] })
  await vm.refreshFolders()
  expect(vm.folderError).toBeNull()
  expect(vm.loadedFolders).toEqual([saved])
  expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1)
})

it.each([
  ['plan', PlansPage],
  ['workout', WorkoutsPage]
])(
  'closes the %s folder editor on acknowledgement even while the list is pending',
  async (kind, page) => {
    const vm = await mountPage(page)
    await flushPromises()
    const reload = Promise.withResolvers<unknown>()
    fetchMock.mockImplementation((path, options) =>
      path === '/api/library/' + kind + '-folders' && !options.method
        ? reload.promise
        : Promise.resolve({})
    )
    vm.openCreateFolder(null)
    vm.folderFormName = 'Base'
    const save = vm.submitFolderForm()
    await flushPromises()
    try {
      expect(vm.isFolderModalOpen).toBe(false)
      expect(vm.savingFolder).toBe(false)
    } finally {
      reload.resolve({ tree: [], flat: [] })
      await save
    }
  }
)

it.each([
  [PlansPage, 'isDeletePlanModalOpen', 'confirmDeletePlan', 'deletePlan'],
  [WorkoutsPage, 'isDeleteModalOpen', 'confirmDelete', 'deleteTemplate'],
  [PlansPage, 'isDeleteFolderModalOpen', 'openDeleteFolder', 'deleteFolder'],
  [WorkoutsPage, 'isDeleteFolderModalOpen', 'openDeleteFolder', 'deleteFolder'],
  [PlansPage, 'isMovePlansModalOpen', 'openMovePlansModal', 'moveSelectedPlans'],
  [WorkoutsPage, 'isMoveTemplatesModalOpen', 'openMoveTemplatesModal', 'moveSelectedTemplates']
] as const)(
  'locks library dialog %# only until the request settles',
  async (page, flag, open, submit) => {
    const wrapper = await mountSuspended(page as any, {
      shallow: true,
      global: {
        stubs: {
          UiSaveModal: false,
          UModal: {
            props: {
              open: Boolean,
              dismissible: { type: Boolean, default: true },
              close: { type: Boolean, default: true }
            },
            template:
              '<div v-if="open" class="dialog" :data-dismissible="dismissible" :data-close="close"><slot name="body"/><slot name="footer"/></div>'
          }
        }
      }
    })
    const vm = wrapper.vm as any
    vm.librarySource = 'athlete'
    await flushPromises()
    const moving = submit.startsWith('move')
    await vm[open](moving ? ['a'] : { id: 'a', name: 'Base' })
    if (moving)
      vm[page === PlansPage ? 'movePlansTargetScope' : 'moveTemplatesTargetScope'] = 'unfiled'
    const request = Promise.withResolvers<never>()
    fetchMock.mockReturnValueOnce(request.promise)
    const pending = vm[submit]()
    await flushPromises()
    try {
      expect(fetchMock.mock.calls.at(-1)?.[1].timeout).toBe(60_000)
      const modal = wrapper.get('.dialog')
      expect(modal.attributes('data-dismissible')).toBe('false')
      expect(modal.attributes('data-close')).toBe('false')
      expect(modal.find('fieldset[disabled]').exists()).toBe(true)
      if (moving) expect(modal.find('fieldset[inert]').exists()).toBe(true)
    } finally {
      request.reject(new Error('offline'))
      await pending
      await flushPromises()
    }
    expect(vm[flag]).toBe(true)
    expect(wrapper.get('.dialog').attributes('data-dismissible')).toBe('true')
    wrapper.unmount()
  }
)

it.each([
  ['workouts', WorkoutsPage, 'showFolderSlideover'],
  ['plans', PlansPage, 'showFolderModal']
] as const)('opens the %s folder editor above the mobile folder list', async (kind, page, show) => {
  const wrapper = await mountSuspended(page as any, {
    global: {
      stubs: {
        UDashboardPanel: true,
        PlanUseModal: true,
        PlanShareModal: true,
        WorkoutTemplatePreviewModal: true,
        WorkoutFolderSelector: true,
        TrainingPlanFolderSelector: true
      }
    }
  })
  try {
    const vm = wrapper.vm as any
    vm.librarySource = 'athlete'
    vm[show] = true
    await flushPromises()
    vm.openCreateFolder(null)
    await flushPromises()
    const dialogs = document.querySelectorAll('[role="dialog"]')
    expect(dialogs).toHaveLength(2)
    expect(dialogs[1].textContent).toContain(kind + '_new_folder')
  } finally {
    wrapper.unmount()
  }
})

it('removes dropped plans from the selection only after a successful move', async () => {
  const vm = await mountPage(PlansPage)
  vm.librarySource = 'athlete'
  await flushPromises()
  vm.togglePlanSelection('a')
  vm.togglePlanSelection('b')
  vm.onPlanDragStart({ id: 'a' })
  const drop = { planIds: vm.draggedItem.ids, folderId: 'target' }
  fetchMock.mockRejectedValueOnce(new Error('offline'))
  await vm.dropPlansToFolder(drop)
  expect(vm.selectedPlanIds).toEqual(['a', 'b'])

  const move = Promise.withResolvers<unknown>()
  fetchMock.mockReturnValueOnce(move.promise)
  const pending = vm.dropPlansToFolder(drop)
  vm.togglePlanSelection('c')
  move.resolve({ success: true })
  await pending
  expect(vm.selectedPlanIds).toEqual(['c'])
})

it.each([
  [PlansPage, 'plans', 'planItems'],
  [WorkoutsPage, 'loadedTemplates', 'templateItems']
] as const)(
  'hides the previous library while loading another source (%#)',
  async (page, data, items) => {
    const wrapper = await mountSuspended(page as any, { shallow: true })
    const vm = wrapper.vm as any
    vm.librarySource = 'athlete'
    await flushPromises()
    vm[data] = [{ id: 'athlete-item' }]
    await flushPromises()
    expect(vm[items]).toEqual([{ id: 'athlete-item' }])

    const next = Promise.withResolvers<never[]>()
    listRequest.mockReturnValueOnce(next.promise)
    try {
      vm.librarySource = 'coach'
      await vi.waitFor(() => expect(vm.loading).toBe(true))
      expect(vm[items]).toEqual([])
    } finally {
      next.resolve([])
      await flushPromises()
      wrapper.unmount()
    }
  }
)
