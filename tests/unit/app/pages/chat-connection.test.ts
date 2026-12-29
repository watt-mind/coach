// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { useRouter } from '#imports'
import Page from '../../../../app/pages/chat.vue'
import {
  CHAT_OUTGOING_QUEUE_STORAGE_KEY,
  clearChatOutgoingQueue
} from '../../../../app/utils/chat-outgoing-queue'

const { auth, route } = vi.hoisted(() => ({
  auth: { userId: 'athlete' },
  route: { query: {} as Record<string, string>, path: '/chat', params: {}, meta: {} }
}))

mockNuxtImport('useAuth', () => () => ({ data: ref({ user: { id: auth.userId } }) }))
mockNuxtImport('useRoute', () => () => route)
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

const HOUR = 60 * 60 * 1000
const room = (roomId: string, age = 0) => ({ roomId, roomName: roomId, index: Date.now() - age })

let rooms: any[]
let history: Record<string, any[]>
/** The list of rooms and new rooms can fail. */
let broken: { list?: boolean; create?: boolean }
let sends: { body: any; respond: (response: Response) => void; fail: () => void }[]
const api = vi.fn()
let replace: MockInstance

const stored = () => JSON.parse(sessionStorage.getItem(CHAT_OUTGOING_QUEUE_STORAGE_KEY) || '{}')
const wrappers: any[] = []

async function openPage(query: Record<string, string> = {}) {
  route.query = query
  const wrapper = await mountSuspended(Page, {
    shallow: true,
    global: {
      stubs: {
        ChatSidebar: { template: '<i />', methods: { close() {} } },
        ChatInput: {
          template: '<i />',
          methods: { focus() {}, restoreAttachments() {}, clearAttachments() {} }
        },
        UDashboardPanel: { template: '<div><slot name="header" /><slot name="body" /></div>' }
      }
    }
  })
  wrappers.push(wrapper)
  await flushPromises()
  return { wrapper, vm: wrapper.vm as any }
}
/** A reload takes the page and its running requests, and leaves what is stored. */
function reload() {
  const kept = sessionStorage.getItem(CHAT_OUTGOING_QUEUE_STORAGE_KEY)
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  sessionStorage.setItem(CHAT_OUTGOING_QUEUE_STORAGE_KEY, kept || '{}')
  sends = []
}
const created = () =>
  api.mock.calls.filter(([url, options]) => url === '/api/chat/rooms' && options?.method === 'POST')

beforeEach(() => {
  sessionStorage.clear()
  auth.userId = 'athlete'
  rooms = [room('a')]
  history = {}
  broken = {}
  sends = []
  replace = vi.spyOn(useRouter(), 'replace').mockResolvedValue(undefined)
  api.mockReset().mockImplementation(async (url: string, options?: any) => {
    if (url === '/api/chat/rooms') {
      if (options?.method === 'POST') {
        if (broken.create) throw new Error('offline')
        return room('new')
      }
      if (broken.list) throw new Error('offline')
      return [...rooms]
    }
    if (url.startsWith('/api/chat/messages?')) return history[url.split('roomId=')[1]!] ?? []
    if (url === '/api/profile/quotas') return { quotas: [] }
    return {}
  })
  vi.stubGlobal('$fetch', api)
  vi.stubGlobal('fetch', (_url: string, options: any) => {
    return new Promise((respond, reject) =>
      sends.push({
        body: JSON.parse(options.body),
        respond,
        fail: () => reject(new TypeError('Failed to fetch'))
      })
    )
  })
  vi.stubGlobal(
    'WebSocket',
    class {
      close() {}
      send() {}
    }
  )
})
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each(['turn', 'approval'])('resumes a hidden %s with the finished answer', async (kind) => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  try {
    const question = { id: 'm', role: 'user', content: 'How was my ride?' }
    const metadata = { turnId: 't', turnStatus: 'COMPLETED' }
    history.a = [{ ...question, metadata: { ...metadata, turnStatus: 'RUNNING' } }]
    const { vm } = await openPage()
    if (kind === 'approval') vm.startApprovalSync('a', Date.now() - 1000)
    api.mockClear()
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(6000)
    expect(api.mock.calls.filter(([url]) => url.startsWith('/api/chat/'))).toHaveLength(0)

    history.a = [
      { ...question, metadata },
      { id: 'answer', role: 'assistant', content: 'Steady ride', updatedAt: new Date(), metadata }
    ]
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(vm.chatMessages.some((message: any) => message.id === 'answer')).toBe(true)
    api.mockClear()
    await vi.advanceTimersByTimeAsync(6000)
    expect(api.mock.calls.filter(([url]) => url.startsWith('/api/chat/'))).toHaveLength(0)
  } finally {
    hidden.mockRestore()
  }
})

describe('a message on its way when the page is reloaded (CW-1428)', () => {
  async function sendAndReload() {
    const { vm } = await openPage()
    vm.input = 'How was my ride?'
    void vm.onSubmit()
    expect(stored().a).toHaveLength(1)
    await flushPromises()
    expect(sends).toHaveLength(1)
    // Shown as any sent message, not as a waiting one
    expect(vm.queuedMessageCount).toBe(0)
    expect(vm.chatMessages.filter((m: any) => m.role === 'user')).toHaveLength(1)
    const id = sends[0]!.body.messages[0].id
    reload()
    return id
  }

  it('goes out again under the same id, in its own room', async () => {
    const id = await sendAndReload()
    // Quiet for long, so the page would start a new chat
    rooms = [room('b', HOUR), room('a', 2 * HOUR)]
    const { vm } = await openPage()

    expect(vm.currentRoomId).toBe('a')
    expect(created()).toHaveLength(0)
    expect(sends.map(({ body }) => [body.roomId, body.messages[0].id])).toEqual([['a', id]])
  })

  it('is not sent again when it had arrived', async () => {
    const id = await sendAndReload()
    history.a = [
      {
        id,
        role: 'user',
        content: 'How was my ride?',
        metadata: { turnId: 't', turnStatus: 'COMPLETED' }
      }
    ]
    await openPage()

    expect(sends).toHaveLength(0)
    expect(stored().a).toEqual([])
  })

  it('waits in the message field when it is old', async () => {
    await sendAndReload()
    vi.useFakeTimers({ now: Date.now() + 24 * HOUR, toFake: ['Date'] })
    rooms = [room('a', 24 * HOUR)]
    const { vm } = await openPage()

    expect(sends).toHaveLength(0)
    expect(vm.input).toBe('How was my ride?')
    expect(stored().a).toEqual([])
  })

  it('never goes out under another account', async () => {
    await sendAndReload()
    auth.userId = 'someone-else'
    const { vm } = await openPage()

    expect(sends).toHaveLength(0)
    expect(vm.input).toBe('')
    expect(vm.chatMessages).toEqual([])
  })
})

it('puts a message kept by an earlier version of the app in the message field (CW-1428)', async () => {
  sessionStorage.setItem(
    CHAT_OUTGOING_QUEUE_STORAGE_KEY,
    JSON.stringify({
      a: [{ id: 'm', roomId: 'a', text: 'Hi', attachments: [], createdAt: new Date() }]
    })
  )
  const { vm } = await openPage()
  expect(sends).toHaveLength(0)
  expect(vm.input).toBe('Hi')
})

it('stores nothing of a send that fails after signing out (CW-1428)', async () => {
  const { vm } = await openPage()
  vm.input = 'Private'
  void vm.onSubmit()
  await flushPromises()
  clearChatOutgoingQueue()
  sends[0]!.fail()
  await vi.waitFor(() => expect(vm.queueDispatchInFlightByRoom.a).toBe(false))
  expect(sessionStorage.getItem(CHAT_OUTGOING_QUEUE_STORAGE_KEY) ?? '').not.toContain('Private')
  expect(vm.queuedMessageCount).toBe(0)
})

it('forgets the unsent messages of a deleted room (CW-1428)', async () => {
  rooms = [room('a'), room('b')]
  const { vm } = await openPage()
  vm.input = 'Private'
  void vm.onSubmit()
  await flushPromises()
  sends[0]!.fail()
  await vi.waitFor(() => expect(vm.queuedMessageCount).toBe(1))
  await vm.deleteRoom('a')
  expect(stored().a).toEqual([])
})

it('forgets a message once it has arrived, also after the page was left', async () => {
  const { vm } = await openPage()
  vm.input = 'Hello'
  void vm.onSubmit()
  await flushPromises()
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  expect(stored().a).toHaveLength(1)
  sends[0]!.respond(new Response('data: [DONE]\n\n'))
  await vi.waitFor(() => expect(stored().a).toEqual([]))
})

it('keeps a message that failed, waiting and once', async () => {
  const { vm } = await openPage()
  vm.input = 'Hello'
  void vm.onSubmit()
  await flushPromises()
  sends[0]!.fail()
  await vi.waitFor(() => expect(vm.queuedMessageCount).toBe(1))
  expect(stored().a).toMatchObject([{ text: 'Hello', failed: true, attempts: 1 }])
  expect(stored().a[0].sending).toBeUndefined()
  expect(vm.chatMessages.filter((m: any) => m.role === 'user')).toHaveLength(1)
})

it('offers a retry and creates no room when the rooms cannot be loaded (CW-1428)', async () => {
  broken.list = true
  const { vm } = await openPage({ room: 'a' })
  expect(created()).toHaveLength(0)
  expect(vm.loadingMessages).toBe(false)
  expect(vm.messagesLoadError).toBeTruthy()
  expect(replace).not.toHaveBeenCalledWith({ query: {} })

  broken.list = false
  await vm.retryChatLoad()
  expect(vm.currentRoomId).toBe('a')
  expect(vm.messagesLoadError).toBeNull()
})

it('offers a retry when the first room cannot be created (CW-1428)', async () => {
  broken.create = true
  const { vm } = await openPage({ initialMessage: 'Explain this' })
  expect(vm.loadingMessages).toBe(false)
  expect(vm.messagesLoadError).toBeTruthy()

  broken.create = false
  await vm.retryChatLoad()
  expect(vm.currentRoomId).toBe('new')
  expect(vm.input).toBe('Explain this')
})

it('keeps what was typed while a prefilled chat was opening (CW-1428)', async () => {
  let open!: () => void
  const answer = api.getMockImplementation()!
  api.mockImplementation(async (url: string, options?: any) => {
    if (url === '/api/chat/rooms' && !options)
      await new Promise<void>((resolve) => (open = resolve))
    return answer(url, options)
  })
  const { vm } = await openPage({ initialMessage: 'Explain this workout' })
  vm.input = 'It felt hard'
  open()
  await vi.waitFor(() => expect(vm.input).toBe('Explain this workout\n\nIt felt hard'))
})

describe('the list of chats (CW-1508)', () => {
  function hold(matches: (url: string, options?: any) => boolean) {
    const held = Promise.withResolvers<any>()
    const answer = api.getMockImplementation()!
    api.mockImplementation((url: string, options?: any) =>
      matches(url, options) ? held.promise : answer(url, options)
    )
    return held
  }

  it('stays in the chat that was opened while another one was deleted', async () => {
    rooms = [room('a'), room('b'), room('c')]
    const { vm } = await openPage()
    const deletion = hold((_url, options) => options?.method === 'DELETE')
    const ended = vm.deleteRoom('a')
    await vm.selectRoom('c')
    deletion.resolve({})
    await ended
    expect(vm.currentRoomId).toBe('c')
  })

  it('opens the next chat after the open one was deleted, or the previous one', async () => {
    rooms = [room('a'), room('b'), room('c')]
    const { vm } = await openPage()
    await vm.deleteRoom('a')
    expect(vm.currentRoomId).toBe('b')
    await vm.selectRoom('c')
    await vm.deleteRoom('c')
    expect(vm.currentRoomId).toBe('b')
  })

  it('creates one chat on a double click and leaves the one opened meanwhile', async () => {
    rooms = [room('a'), room('b')]
    const { vm } = await openPage()
    const creation = hold((url, options) => url === '/api/chat/rooms' && options?.method === 'POST')
    const clicks = [vm.createNewChat(), vm.createNewChat()]
    expect(created()).toHaveLength(1)
    await vm.selectRoom('b')
    creation.resolve(room('new'))
    await Promise.all(clicks)
    expect(vm.currentRoomId).toBe('b')
    expect(vm.rooms.map((r: any) => r.roomId)).toEqual(['new', 'a', 'b'])
    await vm.createNewChat()
    expect(vm.currentRoomId).toBe('new')
  })

  it('does not open a chat that was deleted just before', async () => {
    rooms = [room('a'), room('b'), room('c')]
    const { vm } = await openPage()
    const list = hold((url, options) => url === '/api/chat/rooms' && !options)
    const first = vm.deleteRoom('b')
    await flushPromises()
    const second = vm.deleteRoom('a')
    await flushPromises()
    expect(vm.currentRoomId).toBe('c')
    list.resolve([room('c')])
    await Promise.all([first, second])
  })

  it('opens the new chat although the open one was deleted meanwhile', async () => {
    rooms = [room('a'), room('b')]
    const { vm } = await openPage()
    const creation = hold((url, options) => url === '/api/chat/rooms' && options?.method === 'POST')
    const opening = vm.createNewChat()
    await vm.deleteRoom('a')
    expect(vm.currentRoomId).toBe('b')
    creation.resolve(room('new'))
    await opening
    expect(vm.currentRoomId).toBe('new')
  })

  it('keeps a new chat, and leaves out a deleted one, when an older list arrives', async () => {
    rooms = [room('a'), room('b')]
    const { vm } = await openPage()
    const older = Promise.withResolvers<any>()
    api.mockImplementationOnce(() => older.promise)
    const loading = vm.loadRooms(false)
    await vm.createNewChat()
    rooms = [room('new'), room('a')]
    await vm.deleteRoom('b')
    older.resolve([room('a'), room('b')])
    await loading
    expect(vm.rooms.map((r: any) => r.roomId)).toEqual(['new', 'a'])
  })

  it('keeps a prefilled text for its own chat when another one was opened', async () => {
    const creation = hold((url, options) => url === '/api/chat/rooms' && options?.method === 'POST')
    const { vm } = await openPage({ initialMessage: 'Explain this workout' })
    await vm.selectRoom('a')
    creation.resolve(room('new'))
    await flushPromises()
    expect(vm.currentRoomId).toBe('a')
    expect(vm.input).toBe('')
    await vm.selectRoom('new')
    expect(vm.input).toBe('Explain this workout')
  })

  it('keeps a prefilled text when a new chat was asked for while the list was loading', async () => {
    const list = hold((url, options) => url === '/api/chat/rooms' && !options)
    const creation = hold((url, options) => url === '/api/chat/rooms' && options?.method === 'POST')
    const { vm } = await openPage({ initialMessage: 'Explain this workout' })
    const click = vm.createNewChat()
    list.resolve([room('a')])
    await flushPromises()
    creation.resolve(room('new'))
    await click
    await vi.waitFor(() => expect(vm.input).toBe('Explain this workout'))
    expect(created()).toHaveLength(1)
  })
})

it('lists a new chat once when a refresh already brought it', async () => {
  const { vm } = await openPage()
  const answer = api.getMockImplementation()!
  const creating = Promise.withResolvers<any>()
  api.mockImplementation((url: string, options?: any) =>
    url === '/api/chat/rooms' && options?.method === 'POST'
      ? creating.promise
      : answer(url, options)
  )
  const opened = vm.createNewChat()
  rooms = [room('new'), ...rooms]
  await vm.loadRooms(false)
  creating.resolve(room('new'))
  await opened
  expect(vm.rooms.filter((entry: any) => entry.roomId === 'new')).toHaveLength(1)
})

it('moves the room of the latest message to the top with that message as its preview', async () => {
  rooms = [
    { ...room('new', HOUR), lastMessage: { content: 'Newer chat' } },
    { ...room('old', 5 * HOUR), lastMessage: { content: 'Old answer' } }
  ]
  const old = { id: 'm1', role: 'assistant', content: 'Old answer' }
  history.old = [{ ...old, createdAt: new Date(Date.now() - 5 * HOUR).toISOString() }]
  const { vm } = await openPage({ room: 'old' })
  expect(vm.currentRoomId).toBe('old')
  expect(vm.rooms.map((entry: any) => entry.roomId)).toEqual(['new', 'old'])

  const createdAt = new Date().toISOString()
  history.old = [
    ...history.old!,
    {
      id: 'm2',
      role: 'user',
      content: 'And today?',
      createdAt,
      metadata: { senderId: 'athlete' }
    },
    // The server sends an answer without text yet as a space
    { id: 'm3', role: 'assistant', content: ' ', createdAt }
  ]
  await vm.loadMessages('old', { silent: true })
  expect(vm.rooms.map((entry: any) => entry.roomId)).toEqual(['old', 'new'])
  expect(vm.rooms[0].lastMessage).toMatchObject({ content: 'And today?', senderId: 'athlete' })

  history.old[2].content = 'Rest today.'
  await vm.loadMessages('old', { silent: true })
  expect(vm.rooms[0].lastMessage.content).toBe('Rest today.')
})

it('takes no input in a chat memory while it is being saved', async () => {
  const wrapper = await mountSuspended(Page, {
    shallow: true,
    global: {
      stubs: {
        ChatSidebar: true,
        UDashboardPanel: true,
        USlideover: { template: '<div><slot name="body" /><slot name="footer" /></div>' }
      }
    }
  })
  wrappers.push(wrapper)
  await flushPromises()
  const vm = wrapper.vm as any
  const isLocked = () =>
    wrapper.findAllComponents({ name: 'UTextarea' }).map((input) => input.props('disabled'))

  let answer = (_: object) => {}
  api.mockImplementation(
    (url: string, options?: any) =>
      new Promise((resolve) => (options?.method ? (answer = resolve) : resolve({})))
  )
  vm.startEditingMemory({ id: 'm1', content: 'My FTP is 250 W', scope: 'GLOBAL' })
  await flushPromises()
  expect(isLocked()).toEqual([false])

  const saving = vm.saveEditedMemory()
  await flushPromises()
  expect(isLocked()).toEqual([true])

  answer({})
  await saving
  vm.startEditingMemory({ id: 'm1', content: 'My FTP is 250 W', scope: 'GLOBAL' })
  await flushPromises()
  expect(isLocked()).toEqual([false])
})
