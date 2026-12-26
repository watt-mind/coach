import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MCP_OAUTH_SCOPES,
  REST_OAUTH_SCOPES,
  validateRestOAuthScopes
} from '../../../../../server/utils/oauth/scopes'
import { MCP_SCOPE_LABELS } from '../../../../../shared/oauth-scope-labels'

const LOCALES = ['de', 'en', 'es', 'fr', 'hu', 'it', 'ja', 'nl', 'ru', 'zh']

describe('OAuth scope registry and labels', () => {
  it('accepts issue:read and issue:write as valid REST OAuth scopes', () => {
    expect(validateRestOAuthScopes(['issue:read', 'issue:write'])).toEqual([
      'issue:read',
      'issue:write'
    ])
  })

  it('defines labels and translations across all locales for every REST and MCP scope', () => {
    const allScopes = new Set<string>([...REST_OAUTH_SCOPES, ...MCP_OAUTH_SCOPES])

    for (const scope of allScopes) {
      expect(MCP_SCOPE_LABELS[scope], `Missing MCP_SCOPE_LABELS entry for ${scope}`).toBeDefined()
    }

    for (const locale of LOCALES) {
      const file = resolve(process.cwd(), `app/i18n/${locale}/auth.json`)
      const translations = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>

      for (const scope of allScopes) {
        const keyBase = `oauth_scope_${scope.replace(':', '_')}`
        expect(
          typeof translations[`${keyBase}_title`],
          `Missing ${keyBase}_title in ${locale}/auth.json`
        ).toBe('string')
        expect(
          typeof translations[`${keyBase}_desc`],
          `Missing ${keyBase}_desc in ${locale}/auth.json`
        ).toBe('string')
      }
    }
  })
})
