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
  vm.requestBlockRemoval(1)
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

it('asks before a removed block takes open generated sessions along (CW-1630)', async () => {
  const session = { managedBy: 'COACH_WATTS', date: '2999-01-04T00:00:00.000Z' }
  const block = { type: 'BASE', primaryFocus: 'TEMPO', durationWeeks: 1 }
  const wrapper = await mountSuspended(PlanTimelineEditor, {
    shallow: true,
    props: {
      planId: 'plan-1',
      startDate: '2026-01-05T00:00:00.000Z',
      blocks: [
        { ...block, id: 'a', name: 'A', order: 1, weeks: [{ workouts: [session] }] },
        {
          ...block,
          id: 'b',
          name: 'B',
          order: 2,
          weeks: [{ workouts: [{ ...session, id: 'asked' }] }]
        },
        { ...block, id: 'c', order: 3, weeks: [{ workouts: [{ ...session, managedBy: 'USER' }] }] }
      ]
    }
  })
  const vm = wrapper.vm as any
  const ids = () => vm.localBlocks.map(({ id }: any) => id)
  vm.requestBlockRemoval(2)
  expect(ids()).toEqual(['a', 'b'])
  vm.requestBlockRemoval(1)
  expect([vm.blockToRemove.id, ids()]).toEqual(['b', ['a', 'b']])
  vm.confirmBlockRemoval()
  expect([vm.blockToRemove, ids()]).toEqual([null, ['a']])

  const request = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', request)
  await vm.requestSave()
  expect(request.mock.calls[0]![1].body.removedGeneratedIds).toEqual(['asked'])
  vi.unstubAllGlobals()
})

it('asks before a shorter block takes open generated sessions along (CW-1630)', async () => {
  const request = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', request)
  const session = { managedBy: 'COACH_WATTS', date: '2999-01-04T00:00:00.000Z' }
  const weeks = [
    { weekNumber: 1, workouts: [{ ...session, id: 'first' }] },
    { weekNumber: 2, workouts: [{ ...session, id: 'second' }] },
    { weekNumber: 3, workouts: [] }
  ]
  const block = { id: 'a', name: 'A', order: 1, type: 'BASE', primaryFocus: 'TEMPO', weeks }
  const wrapper = await mountSuspended(PlanTimelineEditor, {
    shallow: true,
    props: {
      planId: 'plan-1',
      startDate: '2026-01-05T00:00:00.000Z',
      blocks: [{ ...block, durationWeeks: 3 }]
    }
  })
  const vm = wrapper.vm as any
  vm.localBlocks[0].durationWeeks = 2
  await vm.requestSave()
  expect(request).toHaveBeenCalledTimes(1)

  vm.localBlocks[0].durationWeeks = 1
  await vm.requestSave()
  expect(vm.blocksToShorten.map(({ id }: any) => id)).toEqual(['a'])
  expect(request).toHaveBeenCalledTimes(1)
  await vm.saveChanges()
  expect([vm.blocksToShorten, request.mock.calls.length]).toEqual([[], 2])
  // The server removes only what the question was about (CW-1633).
  expect(request.mock.calls.map(([, { body }]) => body.removedGeneratedIds)).toEqual([
    [],
    ['second']
  ])
  vi.unstubAllGlobals()
})
