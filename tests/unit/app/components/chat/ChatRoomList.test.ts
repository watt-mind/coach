// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import ChatRoomList from '../../../../../app/components/chat/ChatRoomList.vue'

vi.mock('@tolgee/vue', () => ({ useTranslate: () => ({ t: ref((key: string) => key) }) }))

afterEach(() => vi.unstubAllGlobals())

it('keeps a failed chat rename open and publishes the new title only once it is saved', async () => {
  const request = Promise.withResolvers<unknown>()
  const fetch = vi.fn().mockReturnValueOnce(request.promise)
  vi.stubGlobal('$fetch', fetch)
  const room = { roomId: 'one', roomName: 'First ride' }
  const wrapper = await mountSuspended(ChatRoomList, {
    shallow: true,
    props: { rooms: [room], currentRoomId: 'one', loading: false, deleteRoom: vi.fn() }
  })
  const list = wrapper.vm as any
  list.confirmRename(room)
  list.newRoomName = 'Next ride'
  const first = list.handleRename()
  void list.handleRename()
  expect(list.isRenameModalOpen).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(1)
  request.reject(new Error('offline'))
  await first
  expect(list.isRenameModalOpen).toBe(true)
  expect(list.newRoomName).toBe('Next ride')
  expect(wrapper.emitted('rename')).toBeUndefined()

  fetch.mockResolvedValueOnce({ room: { id: 'one', name: 'Next ride' } })
  await list.handleRename()
  expect(fetch).toHaveBeenLastCalledWith(
    '/api/chat/rooms/one',
    expect.objectContaining({ method: 'PATCH', body: { name: 'Next ride' } })
  )
  expect(wrapper.emitted('rename')).toEqual([['one', 'Next ride']])
  expect(list.isRenameModalOpen).toBe(false)
})

it('only closes the delete dialog after the selected chat was removed', async () => {
  const remove = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const wrapper = await mountSuspended(ChatRoomList, {
    shallow: true,
    props: { rooms: [], currentRoomId: 'one', loading: false, deleteRoom: remove }
  })
  const list = wrapper.vm as any
  list.confirmDelete('one')
  await Promise.all([list.handleDelete(), list.handleDelete()])
  expect(list.isDeleteModalOpen).toBe(true)
  expect(remove).toHaveBeenCalledExactlyOnceWith('one')
  await list.handleDelete()
  expect(remove).toHaveBeenLastCalledWith('one')
  expect(list.isDeleteModalOpen).toBe(false)
})
