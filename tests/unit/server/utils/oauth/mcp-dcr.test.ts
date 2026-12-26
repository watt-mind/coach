import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  findOrCreateCursorMcpApp,
  isCursorCompatibleDcrRequest,
  isRedirectUriAllowed,
  serializeDcrRegistrationResponse
} from '../../../../../server/utils/oauth/mcp-dcr'
import { CURSOR_MCP_REDIRECT_URIS } from '../../../../../server/utils/oauth/cursor-mcp-client'

const { oAuthApp } = vi.hoisted(() => ({
  oAuthApp: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() }
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { oAuthApp } }))

describe('oauth/mcp-dcr', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ['canonical', [...CURSOR_MCP_REDIRECT_URIS]],
    ['full', Array.from({ length: 10 }, (_, i) => `http://localhost:${4000 + i}/callback`)]
  ])('registers many loopback ports against a %s shared row', async (_name, storedUris) => {
    const stored = {
      clientId: 'cursor-client',
      name: 'Cursor MCP',
      isPublicClient: true,
      redirectUris: storedUris,
      createdAt: new Date()
    }
    oAuthApp.findFirst.mockResolvedValue(stored)
    oAuthApp.update.mockImplementation(async ({ data }: any) => Object.assign(stored, data))

    for (let port = 5000; port < 5012; port++) {
      const uri = `http://127.0.0.1:${port}/callback`
      await expect(
        findOrCreateCursorMcpApp({ ownerId: 'owner-1', redirectUris: [uri] })
      ).resolves.toMatchObject({ clientId: 'cursor-client', redirectUris: [uri] })
    }
    expect(stored.redirectUris).toEqual(storedUris)
    expect(oAuthApp.update).not.toHaveBeenCalled()
  })

  it('creates the shared row with only the canonical URIs', async () => {
    oAuthApp.findFirst.mockResolvedValue(null)
    oAuthApp.create.mockImplementation(async ({ data }: any) => ({
      ...data,
      clientId: 'cursor-client'
    }))
    const uri = 'http://localhost:5000/callback'

    const app = await findOrCreateCursorMcpApp({ ownerId: 'owner-1', redirectUris: [uri] })

    expect(oAuthApp.create.mock.calls[0]![0].data.redirectUris).toEqual([
      ...CURSOR_MCP_REDIRECT_URIS
    ])
    expect(oAuthApp.create.mock.calls[0]![0].data.registrationType).toBe('dcr')
    expect(app.redirectUris).toEqual([uri])
  })

  describe('isRedirectUriAllowed', () => {
    const cursor = {
      name: 'Cursor MCP',
      isPublicClient: true,
      redirectUris: [...CURSOR_MCP_REDIRECT_URIS] as string[]
    }
    const loopbacks = [
      'http://localhost:5000/callback',
      'http://127.0.0.1:5001/callback',
      'http://[::1]:5002/callback'
    ]

    it.each([...CURSOR_MCP_REDIRECT_URIS, ...loopbacks])('accepts %s for Cursor', (uri) => {
      expect(isRedirectUriAllowed(cursor, uri)).toBe(true)
    })

    it.each(loopbacks)('rejects unlisted %s for other apps', (uri) => {
      expect(isRedirectUriAllowed({ ...cursor, name: 'Other app' }, uri)).toBe(false)
      expect(isRedirectUriAllowed({ ...cursor, isPublicClient: false }, uri)).toBe(false)
    })

    it.each([
      'https://other.example/callback',
      'http://localhost.other.example/callback',
      'https://localhost:5000/callback',
      'http://localhost:5000/other',
      'http://user:pass@localhost:5000/callback',
      'http://localhost:5000/callback#fragment',
      'not a url'
    ])('rejects %s for Cursor', (uri) => {
      expect(isRedirectUriAllowed(cursor, uri)).toBe(false)
    })
  })

  it('detects Cursor-compatible DCR redirect URIs', () => {
    expect(isCursorCompatibleDcrRequest(['http://localhost:8787/callback'])).toBe(true)
    expect(isCursorCompatibleDcrRequest([...CURSOR_MCP_REDIRECT_URIS])).toBe(true)
    expect(isCursorCompatibleDcrRequest(['http://127.0.0.1:8765/callback'])).toBe(true)
    expect(isCursorCompatibleDcrRequest(['https://evil.example/callback'])).toBe(false)
  })

  it('serializes RFC 7591 registration responses', () => {
    const createdAt = new Date('2026-07-11T12:00:00.000Z')
    expect(
      serializeDcrRegistrationResponse({
        clientId: 'client-1',
        name: 'Cursor MCP',
        redirectUris: ['http://localhost:8787/callback'],
        createdAt
      })
    ).toEqual({
      client_id: 'client-1',
      client_id_issued_at: Math.floor(createdAt.getTime() / 1000),
      client_name: 'Cursor MCP',
      redirect_uris: ['http://localhost:8787/callback'],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code']
    })
  })
})
