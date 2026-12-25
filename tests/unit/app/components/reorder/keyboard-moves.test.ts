// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, defineComponent, h, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ReorderButtons from '../../../../../app/components/ui/ReorderButtons.vue'
import ZoneEditor from '../../../../../app/components/profile/ZoneEditor.vue'
import WorkoutFolderTreeBranch from '../../../../../app/components/workouts/library/WorkoutFolderTreeBranch.vue'
import PlacementModal from '../../../../../app/components/plans/PlanArchitectPlacementModal.vue'
import UDropdownMenu from '#ui/components/DropdownMenu.vue'
import { moveItem } from '../../../../../app/utils/reorder'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({
    t: computed(
      () => (key: string, params?: Record<string, unknown>) =>
        params ? `${key} ${Object.values(params).join(' ')}` : key
    )
  }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

afterEach(() => {
  document.body.innerHTML = ''
})

const List = defineComponent({
  setup() {
    const items = ref(['a', 'b', 'c'])
    return () =>
      h(
        'ul',
        { 'data-reorder-list': '' },
        items.value.map((item, index) =>
          h('li', { key: item }, [
            item,
            h(ReorderButtons, {
              index,
              length: items.value.length,
              label: item,
              onMove: (to: number) => (items.value = moveItem(items.value, index, to))
            })
          ])
        )
      )
  }
})

const announcement = () => document.querySelector('[role="status"]')?.textContent

describe('reorder buttons', () => {
  it('moves an item, keeps focus on it and announces the new position', async () => {
    const wrapper = await mountSuspended(List, { attachTo: document.body })
    const button = (name: string) => wrapper.find<HTMLButtonElement>(`button[aria-label="${name}"]`)

    expect(button('a11y_move_up: a').element.disabled).toBe(true)
    expect(button('a11y_move_down: c').element.disabled).toBe(true)

    await button('a11y_move_down: a').trigger('click')
    expect(wrapper.findAll('li').map((li) => li.text())).toEqual(['b', 'a', 'c'])
    await vi.waitFor(() => expect(document.activeElement).toBe(button('a11y_move_down: a').element))
    await vi.waitFor(() => expect(announcement()).toBe('a11y_moved_to_position a 2 3'))

    // At the end of the list its button is disabled, so focus goes to the other one.
    await button('a11y_move_down: a').trigger('click')
    await vi.waitFor(() => expect(document.activeElement).toBe(button('a11y_move_up: a').element))
  })

  it('saves a reordered list the way a drag does', async () => {
    const zones = [
      { name: 'Z1', min: 0, max: 100 },
      { name: 'Z2', min: 101, max: 200 }
    ]
    const wrapper = await mountSuspended(ZoneEditor, {
      props: { modelValue: zones, title: 'Power', units: 'W', icon: 'i-ph-lightning-bold' }
    })

    await wrapper.find('button[aria-label="a11y_move_down: Z1"]').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[[zones[1], zones[0]]]])
  })
})

describe('moving a folder without dragging', () => {
  it('asks for the same moves as a drop', async () => {
    const node = (id: string) => ({ id, name: id, children: [], subtreeCount: 0 })
    const wrapper = await mountSuspended(WorkoutFolderTreeBranch, {
      props: {
        nodes: [node('one'), node('two'), node('three')],
        parentId: 'parent',
        selectedScope: 'all',
        expandedSet: new Set<string>(),
        allowManage: true
      }
    })
    const menu = wrapper.findAllComponents(UDropdownMenu)[1] as any
    const moves = (menu.props('items') as any[])[0]

    moves.forEach((item: any) => item.onSelect())

    expect(wrapper.emitted('move-folder')!.map(([payload]) => payload)).toEqual([
      { folderId: 'two', parentId: 'parent', beforeId: 'one' },
      { folderId: 'two', parentId: 'parent', beforeId: null },
      { folderId: 'two', parentId: 'one', beforeId: null },
      { folderId: 'two', parentId: null, beforeId: null }
    ])
  })
})

describe('moving a plan workout without dragging', () => {
  it('confirms the week and day to move to', async () => {
    const wrapper = await mountSuspended(PlacementModal, {
      props: {
        placement: { kind: 'move', weekId: 'w2', dayIndex: 3, workoutId: 'x' },
        weeks: [{ id: 'w2', label: 'Week 2' }]
      },
      global: {
        stubs: { UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' } }
      }
    })

    const apply = wrapper.findAll('button').find((b) => b.text() === 'architect_apply')!
    await apply.trigger('click')

    expect(wrapper.emitted('confirm')).toEqual([[{ weekId: 'w2', dayIndex: 3 }]])
  })
})
