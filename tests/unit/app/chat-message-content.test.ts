// @vitest-environment happy-dom
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import ChatMessageContent from '../../../app/components/chat/ChatMessageContent.vue'

vi.mock('@tolgee/vue', () => import('../mocks/tolgee-en'))
mockNuxtImport('useAuth', () => () => ({ data: { value: { user: {} } } }) as any)
mockNuxtImport('useUserStore', () => () => ({ profile: null }) as any)

describe('ChatMessageContent', () => {
  it('skips whitespace-only text parts instead of showing the unknown-part fallback', () => {
    const wrapper = mount(ChatMessageContent, {
      props: {
        message: {
          id: 'message-1',
          role: 'assistant',
          parts: [{ type: 'text', text: '   ' }]
        }
      },
      global: {
        stubs: {
          ChatToolCall: true,
          ChatChart: true,
          ChatToolApproval: true,
          ChatDomainToolCard: true,
          ChatPlannedWorkoutCard: true,
          ChatTicketToolCard: true,
          MDC: true,
          UIcon: true
        }
      }
    })

    expect(wrapper.text()).not.toContain('Unknown part type')
    expect(wrapper.find('.message-part').exists()).toBe(false)
  })

  it('shows what a person wrote as typed', () => {
    const text = 'pace <target> was 5:00\n<b>easy</b> **run** https://example.com'
    const wrapper = mount(ChatMessageContent, {
      props: { message: { id: 'm', role: 'user', parts: [{ type: 'text', text }] } },
      global: { stubs: { MDC: true } }
    })
    expect(wrapper.find('.whitespace-pre-wrap').element.textContent).toBe(text)
    expect(wrapper.find('a').attributes('href')).toBe('https://example.com')
    expect(wrapper.find('b').exists()).toBe(false)
  })

  it('reports the address of an image that does not load (CW-1250)', async () => {
    const url = 'https://example.com/expired.png'
    const wrapper = mount(ChatMessageContent, {
      props: {
        message: { id: 'm', role: 'user', parts: [{ type: 'file', mediaType: 'image/png', url }] }
      },
      global: { stubs: { UIcon: true } }
    })
    await wrapper.find('img').trigger('error')
    expect(wrapper.emitted('image-error')).toEqual([[url]])
  })

  describe('pending approval followed by later messages (CW-1074)', () => {
    const draft = {
      id: 'draft',
      role: 'assistant',
      createdAt: '2026-01-01T10:00:00Z',
      metadata: { turnFinishedAt: '2026-01-01T10:00:10Z' },
      parts: [
        {
          type: 'tool-approval-request',
          approvalId: 'call-1',
          toolCall: { toolName: 'update_workout', args: {} }
        }
      ]
    }
    const userMessage = (createdAt: string) => ({ id: createdAt, role: 'user', createdAt })
    const reply = userMessage('2026-01-01T10:01:00Z')

    const mountDraft = (laterMessages: any[]) =>
      mount(ChatMessageContent, {
        props: { message: draft, allMessages: [draft, ...laterMessages] },
        global: {
          stubs: {
            UIcon: true,
            UTextarea: true,
            UButton: { template: '<button><slot /></button>' }
          }
        }
      })

    const buttonLabels = (wrapper: ReturnType<typeof mountDraft>) =>
      wrapper.findAll('button').map((button) => button.text())

    it('renders it as cancelled without buttons', () => {
      const wrapper = mountDraft([reply])

      expect(wrapper.text()).toContain('Cancelled by a later message.')
      expect(buttonLabels(wrapper)).toEqual([])
    })

    it('keeps the buttons when no user message follows', () => {
      const wrapper = mountDraft([{ id: 'next', role: 'assistant' }])

      expect(buttonLabels(wrapper)).toEqual(['Approve', 'Cancel'])
    })

    it('keeps the buttons for a message sent while the draft was generating', () => {
      const wrapper = mountDraft([userMessage('2026-01-01T10:00:05Z')])

      expect(buttonLabels(wrapper)).toEqual(['Approve', 'Cancel'])
    })

    it('keeps the buttons for a message that has not been sent yet', () => {
      const wrapper = mountDraft([{ ...reply, metadata: { localOnly: true } }])

      expect(buttonLabels(wrapper)).toEqual(['Approve', 'Cancel'])
    })

    it('keeps the recorded result of an answered approval', () => {
      const wrapper = mountDraft([
        {
          id: 'response',
          role: 'tool',
          parts: [{ type: 'tool-approval-response', approvalId: 'call-1', approved: true }]
        },
        reply
      ])

      expect(wrapper.text()).toContain('Approved')
      expect(wrapper.text()).not.toContain('Cancelled by a later message.')
      expect(buttonLabels(wrapper)).toEqual([])
    })

    it('offers the buttons again for a saved answer that never got a turn', () => {
      const answer = (metadata: any) => ({
        id: 'response',
        role: 'tool',
        metadata: { senderId: 'system_tool', ...metadata },
        parts: [{ type: 'tool-approval-response', approvalId: 'call-1', approved: true }]
      })

      expect(buttonLabels(mountDraft([answer({})]))).toEqual(['Approve', 'Cancel'])
      expect(buttonLabels(mountDraft([answer({ turnId: 'turn-2' })]))).toEqual([])
    })

    it('closes a refused draft beside the corrected one', () => {
      const wrapper = mountDraft([
        {
          id: 'result',
          role: 'tool',
          metadata: { turnId: 'turn-2' },
          parts: [{ type: 'tool-result', toolCallId: 'call-1', result: { error: 'Taken' } }]
        },
        {
          id: 'corrected',
          role: 'assistant',
          metadata: { turnId: 'turn-2' },
          parts: [{ type: 'tool-approval-request', approvalId: 'call-2' }]
        }
      ])

      expect(wrapper.text()).toContain('Replaced by a newer request.')
      expect(buttonLabels(wrapper)).toEqual([])
    })

    it('shows a declined action as declined', () => {
      const wrapper = mountDraft([
        {
          id: 'response',
          role: 'tool',
          parts: [{ type: 'tool-approval-response', approvalId: 'call-1', approved: false }]
        }
      ])

      expect(wrapper.text()).toContain('Declined')
      expect(wrapper.text()).not.toContain('Approved')
    })
  })

  it('offers an approved action again when it was refused (CW-1454)', () => {
    const wrapper = mount(ChatMessageContent, {
      props: {
        message: {
          id: 'draft',
          role: 'assistant',
          parts: [
            {
              type: 'tool-approval-request',
              approvalId: 'call-1',
              toolCall: { toolName: 'update_workout', args: {} }
            }
          ]
        },
        allMessages: [
          {
            id: 'result',
            role: 'tool',
            parts: [
              { type: 'tool-result', toolCallId: 'call-1', result: { error: 'The time changed.' } }
            ]
          }
        ]
      },
      global: { stubs: { UIcon: true, UButton: { template: '<button><slot /></button>' } } }
    })

    expect(wrapper.text()).toContain('The time changed.')
    expect(wrapper.text()).not.toContain('{"error"')
    const labels = wrapper.findAll('button').map((button) => button.text())
    expect(labels).toEqual(['Approve', 'Cancel'])
  })

  describe('tool calls of a reloaded chat (CW-1411)', () => {
    const mountCall = (part: any, props: any = {}) =>
      mount(ChatMessageContent, {
        props: {
          message: {
            id: 'm',
            role: 'assistant',
            metadata: { turnStatus: 'COMPLETED' },
            parts: [
              {
                type: 'tool-log_hydration_intake',
                toolCallId: 'c',
                state: 'output-available',
                ...part
              }
            ]
          },
          ...props
        },
        global: { stubs: { UIcon: true, UBadge: { template: '<b><slot /></b>' } } }
      })

    it.each([
      ['refused', { output: { success: false } }, 'error'],
      ['failed', { output: { error: 'Not found' } }, 'error'],
      ['threw, saved without a result', {}, 'error'],
      ['succeeded', { output: { message: 'Logged 500ml.' } }, 'success']
    ])('marks a call that %s', (_label, part, badge) => {
      expect(mountCall(part).find('b').text()).toBe(badge)
    })

    it('marks a planned workout that could not be created', () => {
      const wrapper = mountCall({
        type: 'tool-create_planned_workout',
        input: { date: '2026-01-12', title: 'Ride' }
      })
      expect(wrapper.find('b').text()).toBe('error')
    })

    it('shows no card for a request where approvals are not offered', () => {
      const wrapper = mountCall({ state: 'approval-requested' }, { showApprovals: false })
      expect(wrapper.text()).toBe('')
    })
  })
})
