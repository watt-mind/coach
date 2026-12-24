import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ResendService } from '../../../../../server/utils/services/resendService'
import { prisma } from '../../../../../server/utils/db'
import { DeliveryNotYetRecordedError } from '../../../../../server/utils/integration-errors'

// Mock prisma
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    emailDelivery: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    },
    emailSuppression: {
      upsert: vi.fn()
    },
    user: {
      updateMany: vi.fn()
    }
  }
}))

describe('ResendService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('processWebhookEvent', () => {
    const mockEmailId = 'resend-msg-123'
    const mockCreatedAt = '2026-02-21T12:00:00Z'
    const mockDelivery = {
      id: 'delivery-uuid-1',
      toEmail: 'athlete@example.com',
      providerMessageId: mockEmailId,
      status: 'SENT'
    }

    it('should update delivery status to SENT', async () => {
      vi.mocked(prisma.emailDelivery.findUnique).mockResolvedValue(mockDelivery as any)

      const result = await ResendService.processWebhookEvent(
        'email.sent',
        { email_id: mockEmailId },
        mockCreatedAt
      )

      expect(result.handled).toBe(true)
      expect(prisma.emailDelivery.update).toHaveBeenCalledWith({
        where: { id: mockDelivery.id },
        data: { sentAt: new Date(mockCreatedAt) }
      })
      expect(prisma.emailDelivery.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: mockDelivery.id }),
        data: { status: 'SENT' }
      })
    })

    it('should update delivery status to DELIVERED', async () => {
      vi.mocked(prisma.emailDelivery.findUnique).mockResolvedValue(mockDelivery as any)

      const result = await ResendService.processWebhookEvent(
        'email.delivered',
        { email_id: mockEmailId },
        mockCreatedAt
      )

      expect(result.handled).toBe(true)
      expect(prisma.emailDelivery.update).toHaveBeenCalledWith({
        where: { id: mockDelivery.id },
        data: { deliveredAt: new Date(mockCreatedAt) }
      })
      expect(prisma.emailDelivery.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: mockDelivery.id }),
        data: { status: 'DELIVERED' }
      })
    })

    it('should update delivery status to BOUNCED and add to suppression list', async () => {
      vi.mocked(prisma.emailDelivery.findUnique).mockResolvedValue(mockDelivery as any)

      const result = await ResendService.processWebhookEvent(
        'email.bounced',
        { email_id: mockEmailId },
        mockCreatedAt
      )

      expect(result.handled).toBe(true)
      expect(prisma.emailDelivery.update).toHaveBeenCalledWith({
        where: { id: mockDelivery.id },
        data: { bouncedAt: new Date(mockCreatedAt) }
      })
      expect(prisma.emailDelivery.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: mockDelivery.id }),
        data: { status: 'BOUNCED' }
      })

      expect(prisma.emailSuppression.upsert).toHaveBeenCalledWith({
        where: expect.objectContaining({
          email_reason_active: {
            email: mockDelivery.toEmail,
            reason: 'BOUNCE',
            active: true
          }
        }),
        create: expect.objectContaining({
          email: mockDelivery.toEmail,
          reason: 'BOUNCE'
        }),
        update: expect.any(Object)
      })

      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { email: mockDelivery.toEmail },
        data: expect.objectContaining({
          emailStatus: 'BOUNCED'
        })
      })
    })

    it.each([
      ['email.bounced', 'BOUNCE'],
      ['email.complained', 'COMPLAINT']
    ])('takes the address of a deleted account from %s', async (type, reason) => {
      const deleted = { ...mockDelivery, toEmail: '' }
      vi.mocked(prisma.emailDelivery.findUnique).mockResolvedValue(deleted as any)

      await ResendService.processWebhookEvent(type, { email_id: mockEmailId }, mockCreatedAt)
      expect(prisma.emailSuppression.upsert).not.toHaveBeenCalled()

      const data = { email_id: mockEmailId, to: ['gone@example.com'] }
      await ResendService.processWebhookEvent(type, data, mockCreatedAt)
      expect(prisma.emailSuppression.upsert).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          create: { email: 'gone@example.com', reason, source: 'webhook' }
        })
      )
      expect(prisma.emailDelivery.update).toHaveBeenLastCalledWith({
        where: { id: mockDelivery.id },
        data: expect.not.objectContaining({ toEmail: expect.anything() })
      })
    })

    it('retries while a send to the recipient has not stored its message id', async () => {
      vi.mocked(prisma.emailDelivery.findUnique).mockResolvedValue(null)
      vi.mocked(prisma.emailDelivery.findFirst).mockResolvedValue({ id: 'delivery-1' } as any)

      const error = await ResendService.processWebhookEvent(
        'email.opened',
        { email_id: 'unknown', to: ['athlete@example.com'] },
        mockCreatedAt
      ).catch((error: unknown) => error)

      expect(error).toBeInstanceOf(DeliveryNotYetRecordedError)
      expect((error as Error).message).toContain('unknown')
      expect(prisma.emailDelivery.update).not.toHaveBeenCalled()
    })

    it('skips events of emails sent without a delivery record (CW-1211)', async () => {
      vi.mocked(prisma.emailDelivery.findUnique).mockResolvedValue(null)
      vi.mocked(prisma.emailDelivery.findFirst).mockResolvedValue(null)

      const result = await ResendService.processWebhookEvent(
        'email.delivered',
        { email_id: 'support-mail', to: ['support@example.com'] },
        mockCreatedAt
      )

      expect(result).toEqual({ handled: false, message: 'Email has no delivery record' })
      expect(prisma.emailDelivery.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            providerMessageId: null,
            status: { in: ['QUEUED', 'SENDING', 'FAILED'] },
            toEmail: { in: ['support@example.com'], mode: 'insensitive' }
          })
        })
      )
      expect(prisma.emailDelivery.update).not.toHaveBeenCalled()
    })

    it('applies an event whose message id is stored during the lookup', async () => {
      vi.mocked(prisma.emailDelivery.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(mockDelivery as any)
      vi.mocked(prisma.emailDelivery.findFirst).mockResolvedValue(null)

      const result = await ResendService.processWebhookEvent(
        'email.bounced',
        { email_id: mockEmailId, to: ['athlete@example.com'] },
        mockCreatedAt
      )

      expect(result.handled).toBe(true)
      expect(prisma.emailSuppression.upsert).toHaveBeenCalled()
    })

    it('should return handled: false for unknown event types', async () => {
      const result = await ResendService.processWebhookEvent(
        'email.unknown_type',
        { email_id: mockEmailId },
        mockCreatedAt
      )
      expect(result.handled).toBe(false)
      expect(result.message).toContain('Unhandled type')
    })
  })

  describe('events out of order', () => {
    // A row that applies the writes the way the database would.
    let row: Record<string, any>

    beforeEach(() => {
      row = { id: 'delivery-1', toEmail: 'athlete@example.com', status: 'SENDING' }
      vi.mocked(prisma.emailDelivery.findUnique).mockImplementation((async () => ({
        ...row
      })) as any)
      vi.mocked(prisma.emailDelivery.update).mockImplementation((async ({ data }: any) =>
        Object.assign(row, data)) as any)
      vi.mocked(prisma.emailDelivery.updateMany).mockImplementation((async ({
        where,
        data
      }: any) => {
        if (!where.status.in.includes(row.status)) return { count: 0 }
        Object.assign(row, data)
        return { count: 1 }
      }) as any)
    })

    const send = (type: string) =>
      ResendService.processWebhookEvent(
        `email.${type}`,
        { email_id: 'msg-1' },
        '2026-02-21T12:00:00Z'
      )

    it.each([
      [['clicked', 'delivered'], 'CLICKED'],
      [['opened', 'sent'], 'OPENED'],
      [['sent', 'delivered', 'opened', 'clicked', 'clicked', 'opened'], 'CLICKED'],
      [['bounced', 'delivered'], 'BOUNCED'],
      [['complained', 'clicked', 'bounced'], 'COMPLAINED'],
      [['clicked', 'complained'], 'COMPLAINED']
    ])('%j ends as %s and keeps every event time', async (events, expected) => {
      for (const event of events) await send(event)

      expect(row.status).toBe(expected)
      for (const event of events) expect(row[`${event}At`]).toBeInstanceOf(Date)
    })

    it('does not let a concurrent earlier event overwrite a later one', async () => {
      await Promise.all([send('clicked'), send('delivered')])

      expect(row.status).toBe('CLICKED')
    })
  })
})
