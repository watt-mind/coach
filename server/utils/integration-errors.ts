export type IntegrationErrorCode = 'AUTH_REVOKED' | 'AUTH_MISSING' | 'PROVIDER_UNAVAILABLE'

export class IntegrationAuthError extends Error {
  readonly code: IntegrationErrorCode
  readonly provider: string
  readonly integrationId: string
  readonly statusCode?: number
  readonly retryable = false

  constructor(params: {
    provider: string
    integrationId: string
    message: string
    code?: Extract<IntegrationErrorCode, 'AUTH_REVOKED' | 'AUTH_MISSING'>
    statusCode?: number
  }) {
    super(params.message)
    this.name = 'IntegrationAuthError'
    this.code = params.code || 'AUTH_REVOKED'
    this.provider = params.provider
    this.integrationId = params.integrationId
    this.statusCode = params.statusCode
  }
}

export class IntegrationProviderError extends Error {
  readonly code: IntegrationErrorCode = 'PROVIDER_UNAVAILABLE'
  readonly provider: string
  readonly integrationId: string
  readonly statusCode?: number
  readonly retryable = true

  constructor(params: {
    provider: string
    integrationId: string
    message: string
    statusCode?: number
  }) {
    super(params.message)
    this.name = 'IntegrationProviderError'
    this.provider = params.provider
    this.integrationId = params.integrationId
    this.statusCode = params.statusCode
  }
}

/** A provider webhook that arrived before the send task recorded its message id. */
export class DeliveryNotYetRecordedError extends Error {
  readonly retryable = true

  constructor(emailId: string) {
    super(`Delivery not found for id: ${emailId}, will retry`)
    this.name = 'DeliveryNotYetRecordedError'
  }
}

/**
 * Another run holds this delivery. Two events for one workout queue the same email twice, so this is
 * normal once: the next attempt finds the email sent and stops, or sends it if the other run failed.
 */
export class EmailNotSendableError extends Error {
  readonly retryable = true

  constructor(message: string) {
    super(message)
    this.name = 'EmailNotSendableError'
  }
}

/**
 * The athlete changed the planned workout while the model wrote the advice about it. The next attempt
 * reads the new plan, so only the last one is worth a report.
 */
export class PlanChangedMeanwhileError extends Error {
  readonly retryable = true

  constructor() {
    super('The planned workout changed while the advice was generated')
    this.name = 'PlanChangedMeanwhileError'
  }
}

export function isIntegrationAuthError(error: unknown): error is IntegrationAuthError {
  return error instanceof IntegrationAuthError
}

export function isIntegrationProviderError(error: unknown): error is IntegrationProviderError {
  return error instanceof IntegrationProviderError
}

export function shouldReportIntegrationErrorToSentry(
  error: unknown,
  attemptNumber?: number,
  maxAttempts?: number
): boolean {
  if (isIntegrationAuthError(error)) {
    return false
  }

  if (
    isIntegrationProviderError(error) ||
    error instanceof DeliveryNotYetRecordedError ||
    error instanceof EmailNotSendableError ||
    error instanceof PlanChangedMeanwhileError
  ) {
    if (!attemptNumber || !maxAttempts) {
      return true
    }
    return attemptNumber >= maxAttempts
  }

  return true
}
