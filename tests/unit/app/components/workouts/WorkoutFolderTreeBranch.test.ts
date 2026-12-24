// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'

import WorkoutFolderTreeBranch from '../../../../../app/components/workouts/library/WorkoutFolderTreeBranch.vue'

vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return { useTranslate: () => ({ t: ref((key: string) => key) }) }
})

describe('workout folder tree', () => {
  it('renders the translated folder menu when folders can be managed', async () => {
    const wrapper = await mountSuspended(WorkoutFolderTreeBranch, {
      props: {
        nodes: [{ id: 'f1', name: 'Base', parentId: null, children: [], subtreeCount: 0 }],
        selectedScope: 'all',
        expandedSet: new Set<string>(),
        allowManage: true
      },
      global: {
        stubs: {
          UDropdownMenu: {
            props: ['items'],
            template: '<div>{{ items.flat().map((item) => item.label).join() }}</div>'
          }
        }
      }
    })

    expect(wrapper.text()).toContain('folder_add_subfolder,folder_rename,folder_delete')
  })
})
