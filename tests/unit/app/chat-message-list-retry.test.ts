// @vitest-environment happy-dom
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import ChatMessageList from '../../../app/components/chat/ChatMessageList.vue'
import { buildSystemNotice } from '../../../app/utils/chat-message-state'

vi.mock('@tolgee/vue', () => import('../mocks/tolgee-en'))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }) as any)
mockNuxtImport('useAuth', () => () => ({ data: { value: null } }) as any)
mockNuxtImport('useQuotaPaywall', () => () => ({ showQuotaPaywall: vi.fn() }) as any)
mockNuxtImport(
  'useServerMessage',
  () => () => ({ errorText: () => '', serverText: (text: string) => text }) as any
)

it('disables Retry and Resume while a request for a turn is running (CW-1342)', async () => {
  const message = {
    id: 'answer',
    role: 'assistant',
    parts: [{ type: 'text', text: 'Partial' }],
    metadata: { turnId: 'turn-1', turnStatus: 'INTERRUPTED' }
  }
  const wrapper = mount(ChatMessageList, {
    shallow: true,
    props: { messages: [message], status: 'ready', loading: false },
    global: {
      renderStubDefaultSlot: true,
      stubs: {
        UChatMessages: {
          props: ['messages'],
          template: '<div><slot name="content" :message="messages[0]" /></div>'
        },
        UButton: {
          props: ['label', 'disabled'],
          template: '<button :disabled="disabled">{{ label }}</button>'
        }
      }
    }
  })
  const buttons = () => wrapper.findAll('button').filter((b) => /Retry|Resume/.test(b.text()))

  expect(buttons().map((b) => b.attributes('disabled'))).toEqual([undefined, undefined])
  await buttons()
    .find((b) => b.text() === 'Retry')!
    .trigger('click')
  expect(wrapper.emitted('retry-turn')).toEqual([['turn-1']])

  await wrapper.setProps({ restartingTurnId: 'turn-1' })
  expect(buttons().map((b) => b.attributes('disabled'))).toEqual(['', ''])
})

it('shows a notice of the app as a message without the actions of an answer', () => {
  const notice = buildSystemNotice('quota_exceeded', 'Limit reached.')
  const wrapper = mount(ChatMessageList, {
    shallow: true,
    props: { messages: [notice], status: 'ready', loading: false },
    global: {
      renderStubDefaultSlot: true,
      stubs: {
        // Like the real list, which leaves out messages without parts.
        UChatMessages: {
          props: ['messages'],
          template:
            '<div><template v-for="message in messages"><slot v-if="message.parts?.length" name="content" :message="message" /></template></div>'
        }
      }
    }
  })
  expect(wrapper.findComponent({ name: 'ChatMessageContent' }).props('message')).toEqual(notice)
  expect(wrapper.findAll('u-button-stub')).toHaveLength(0)
})
