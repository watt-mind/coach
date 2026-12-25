import { beforeEach, describe, expect, it, vi } from 'vitest'

import handler from '../../../../../server/api/admin/debug/ping.post'
import {
  executePublicHttpsPing,
  isPublicIpAddress,
  validatePublicHttpsUrl
} from '../../../../../server/utils/public-https-ping'

const { getServerSessionMock, readBodyMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  readBodyMock: vi.fn()
}))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('h3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('h3')>()
  return {
    ...actual,
    readBody: readBodyMock
  }
})

describe('POST /api/admin/debug/ping', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
  })

  it('rejects non-https URLs', async () => {
    readBodyMock.mockResolvedValue({ url: 'http://example.com/health', method: 'GET' })

    await expect(handler({} as any)).rejects.toMatchObject({ statusCode: 400 })
  })

  it('rejects private and loopback IP addresses', async () => {
    for (const url of [
      'https://127.0.0.1/health',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.1/status',
      'https://[::1]/status',
      'https://localhost/status'
    ]) {
      readBodyMock.mockResolvedValue({ url, method: 'GET' })
      await expect(handler({} as any)).rejects.toMatchObject({ statusCode: 400 })
    }
  })

  it('validates public and non-public IPv4 and IPv6 addresses', () => {
    expect(isPublicIpAddress('93.184.216.34')).toBe(true)
    expect(isPublicIpAddress('2606:2800:220:1:248:1893:25c8:1946')).toBe(true)

    expect(isPublicIpAddress('127.0.0.1')).toBe(false)
    expect(isPublicIpAddress('10.1.2.3')).toBe(false)
    expect(isPublicIpAddress('172.16.5.4')).toBe(false)
    expect(isPublicIpAddress('192.168.1.10')).toBe(false)
    expect(isPublicIpAddress('169.254.169.254')).toBe(false)
    expect(isPublicIpAddress('100.64.0.1')).toBe(false)
    expect(isPublicIpAddress('::1')).toBe(false)
    expect(isPublicIpAddress('fe80::1')).toBe(false)
    expect(isPublicIpAddress('fc00::1')).toBe(false)
    expect(isPublicIpAddress('::ffff:127.0.0.1')).toBe(false)
    expect(isPublicIpAddress('::ffff:169.254.169.254')).toBe(false)
  })

  it('rejects hostnames that resolve to non-public addresses', async () => {
    const lookup = vi.fn().mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 }
    ])

    await expect(
      validatePublicHttpsUrl('https://api.example.com/health', lookup)
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it('re-validates redirects and rejects redirects to non-https or non-public targets', async () => {
    const lookup = vi.fn(async (hostname: string) => {
      if (hostname === 'public.example.com') {
        return [{ address: '93.184.216.34', family: 4 }]
      }
      if (hostname === 'internal-alias.example.com') {
        return [{ address: '169.254.169.254', family: 4 }]
      }
      return [{ address: '93.184.216.35', family: 4 }]
    })

    const sendRequestToHttp = vi.fn().mockResolvedValue({
      status: 302,
      statusText: 'Found',
      headers: { location: 'http://public.example.com/plain' },
      body: ''
    })

    await expect(
      executePublicHttpsPing(
        { url: 'https://public.example.com/start', method: 'GET' },
        { lookup, sendRequest: sendRequestToHttp }
      )
    ).rejects.toMatchObject({ statusCode: 400 })

    const sendRequestToPrivateDns = vi.fn().mockResolvedValue({
      status: 302,
      statusText: 'Found',
      headers: { location: 'https://internal-alias.example.com/meta' },
      body: ''
    })

    await expect(
      executePublicHttpsPing(
        { url: 'https://public.example.com/start', method: 'GET' },
        { lookup, sendRequest: sendRequestToPrivateDns }
      )
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it('allows public https requests and follows redirects to other public https hosts', async () => {
    const lookup = vi.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
    const sendRequest = vi
      .fn()
      .mockResolvedValueOnce({
        status: 302,
        statusText: 'Found',
        headers: { location: 'https://status.example.com/ok' },
        body: ''
      })
      .mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/json' },
        body: '{"ok":true}'
      })

    const res = await executePublicHttpsPing(
      { url: 'https://api.example.com/health', method: 'GET' },
      { lookup, sendRequest }
    )

    expect(res.success).toBe(true)
    expect(res.status).toBe(200)
    expect(sendRequest).toHaveBeenCalledTimes(2)
    expect(lookup).toHaveBeenCalledWith('api.example.com')
    expect(lookup).toHaveBeenCalledWith('status.example.com')
  })
})
