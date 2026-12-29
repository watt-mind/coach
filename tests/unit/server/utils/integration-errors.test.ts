import { describe, expect, it } from 'vitest'
import {
  DeliveryNotYetRecordedError,
  EmailNotSendableError,
  IntegrationAuthError,
  IntegrationProviderError,
  PlanChangedMeanwhileError,
  shouldReportIntegrationErrorToSentry
} from '../../../../server/utils/integration-errors'

describe('integration-errors', () => {
  it('does not report revoked integration auth errors to Sentry', () => {
    const error = new IntegrationAuthError({
      provider: 'whoop',
      integrationId: 'integration-1',
      message: 'Whoop authorization expired or was revoked. Please reconnect Whoop.'
    })

    expect(shouldReportIntegrationErrorToSentry(error, 3, 3)).toBe(false)
  })

  it('reports provider outages only on the final attempt', () => {
    const error = new IntegrationProviderError({
      provider: 'withings',
      integrationId: 'integration-1',
      statusCode: 503,
      message: 'Withings token refresh unavailable (Status 503)'
    })

    expect(shouldReportIntegrationErrorToSentry(error, 1, 3)).toBe(false)
    expect(shouldReportIntegrationErrorToSentry(error, 3, 3)).toBe(true)
  })

  it('reports an email held by another run only on the final attempt (CW-1215)', () => {
    const error = new EmailNotSendableError('Email is not in a sendable state (status: SENDING)')

    expect([1, 2, 3].map((n) => shouldReportIntegrationErrorToSentry(error, n, 3))).toEqual([
      false,
      false,
      true
    ])
  })

  it('reports advice about a changed plan only when the last attempt fails too (CW-1528)', () => {
    const error = new PlanChangedMeanwhileError()

    expect([1, 2, 3].map((n) => shouldReportIntegrationErrorToSentry(error, n, 3))).toEqual([
      false,
      false,
      true
    ])
  })

  it('reports a missing email delivery only on the final attempt, naming the email id', () => {
    const error = new DeliveryNotYetRecordedError('resend-msg-123')

    expect([1, 2, 3, 4].map((n) => shouldReportIntegrationErrorToSentry(error, n, 5))).toEqual([
      false,
      false,
      false,
      false
    ])
    expect(shouldReportIntegrationErrorToSentry(error, 5, 5)).toBe(true)
    expect(error.message).toContain('resend-msg-123')
  })
})
