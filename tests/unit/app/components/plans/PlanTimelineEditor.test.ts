// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import PlanTimelineEditor from '../../../../../app/components/plans/PlanTimelineEditor.vue'

const toast = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: toast }))
vi.mock('@tolgee/vue', () => ({
  useTolgee: () => ({ value: { getLanguage: () => 'en' } }),
  useTranslate: () => {
    const t = (key: string) => key
    return { t: Object.assign(t, { value: t }) }
  }
}))

it('names the timeline it started from, and keeps the changes when that is outdated', async () => {
  const request = vi.fn().mockRejectedValue({ statusCode: 409, data: { message: 'Changed' } })
  vi.stubGlobal('$fetch', request)
  const updatedAt = '2026-01-05T00:00:00.000Z'
  const block = { type: 'BASE', primaryFocus: 'TEMPO', durationWeeks: 2, updatedAt }
  const wrapper = await mountSuspended(PlanTimelineEditor, {
    shallow: true,
    props: {
      planId: 'plan-1',
      startDate: updatedAt,
      blocks: [
        { ...block, id: 'a', name: 'A', order: 1 },
        { ...block, id: 'b', name: 'B', order: 2 }
      ]
    }
  })
  const vm = wrapper.vm as any
  vm.removeBlock(1)
  vm.localBlocks[0].name = 'Typed'
  await vm.saveChanges()

  expect(request.mock.calls[0]![1].body.baseBlocks).toEqual([
    { id: 'a', updatedAt },
    { id: 'b', updatedAt }
  ])
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Changed' }))
  expect(wrapper.emitted('save')).toBeUndefined()
  expect(vm.localBlocks.map((b: any) => b.name)).toEqual(['Typed'])
  vi.unstubAllGlobals()
})
