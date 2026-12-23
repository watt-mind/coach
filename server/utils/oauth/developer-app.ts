import type { OAuthApp } from '@prisma/client'

/** The fields of an OAuth app its owner may read. Secrets are only shown when generated. */
export function toDeveloperApp(app: OAuthApp) {
  return {
    id: app.id,
    name: app.name,
    sourceName: app.sourceName,
    description: app.description,
    homepageUrl: app.homepageUrl,
    logoUrl: app.logoUrl,
    clientId: app.clientId,
    redirectUris: app.redirectUris,
    hasWebhookSecret: Boolean(app.webhookSecret),
    isTrusted: app.isTrusted,
    isOfficial: app.isOfficial,
    isPublic: app.isPublic,
    isPublicClient: app.isPublicClient,
    registrationType: app.registrationType,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt
  }
}
