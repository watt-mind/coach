import { lookup as dnsLookup } from 'node:dns/promises'
import https from 'node:https'
import net from 'node:net'
import type { LookupAddress } from 'node:dns'
import { createError } from 'h3'

export const ALLOWED_PING_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
export type AllowedPingMethod = (typeof ALLOWED_PING_METHODS)[number]

const MAX_REDIRECTS = 5
const REQUEST_TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 512 * 1024

export type LookupFn = (hostname: string) => Promise<LookupAddress[]>

export interface RawPingResponse {
  status: number
  statusText: string
  headers: Record<string, string>
  body: string
}

export type SendRequestFn = (
  url: URL,
  method: AllowedPingMethod,
  pinnedAddress: LookupAddress
) => Promise<RawPingResponse>

export interface PingResult {
  success: boolean
  status?: number
  statusText?: string
  headers?: Record<string, string>
  body?: string
  error?: string
  code?: string
  cause?: unknown
  duration: number
}

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number(part)
    if (octet < 0 || octet > 255) return null
    value = (value << 8) | octet
  }
  return value >>> 0
}

function isPublicIpv4Uint32(ip: number): boolean {
  const a = (ip >>> 24) & 0xff
  const b = (ip >>> 16) & 0xff
  const c = (ip >>> 8) & 0xff

  if (a === 0) return false // 0.0.0.0/8
  if (a === 10) return false // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return false // 100.64.0.0/10 CGNAT
  if (a === 127) return false // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return false // 169.254.0.0/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return false // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return false // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return false // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return false // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return false // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return false // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return false // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast

  return true
}

function parseIpv6ToGroups(ip: string): number[] | null {
  if (ip.includes('%')) return null // reject scoped/zone-indexed addresses

  let normalized = ip.toLowerCase()
  const lastColon = normalized.lastIndexOf(':')
  if (lastColon !== -1 && normalized.includes('.')) {
    const ipv4Part = normalized.slice(lastColon + 1)
    const ipv4 = parseIpv4ToUint32(ipv4Part)
    if (ipv4 === null) return null
    const high = ((ipv4 >>> 16) & 0xffff).toString(16)
    const low = (ipv4 & 0xffff).toString(16)
    normalized = `${normalized.slice(0, lastColon)}:${high}:${low}`
  }

  const halves = normalized.split('::')
  if (halves.length > 2) return null

  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []

  if (halves.length === 1 && left.length !== 8) return null
  if (halves.length === 2 && left.length + right.length >= 8) return null

  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0
  const parts = [...left, ...Array.from({ length: missing }, () => '0'), ...right]
  if (parts.length !== 8) return null

  const groups: number[] = []
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null
    groups.push(parseInt(part, 16))
  }
  return groups
}

function isPublicIpv6Groups(g: number[]): boolean {
  // Unspecified ::
  if (g.every((part) => part === 0)) return false
  // Loopback ::1
  if (g.slice(0, 7).every((part) => part === 0) && g[7] === 1) return false

  // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    (g[5] === 0xffff || g[5] === 0)
  ) {
    const ipv4 = ((g[6]! << 16) | g[7]!) >>> 0
    return isPublicIpv4Uint32(ipv4)
  }

  // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
  if (g[0] === 0x0064 && g[1] === 0xff9b && (g[2] === 0 || g[2] === 1)) {
    const ipv4 = ((g[6]! << 16) | g[7]!) >>> 0
    return isPublicIpv4Uint32(ipv4)
  }

  // Discard 100::/64
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return false
  // Documentation 2001:db8::/32
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false
  // 6to4 2002::/16 (embeds IPv4 in g[1], g[2])
  if (g[0] === 0x2002) {
    const ipv4 = ((g[1]! << 16) | g[2]!) >>> 0
    return isPublicIpv4Uint32(ipv4)
  }
  // Teredo 2001::/32 and ORCHID 2001:10::/28
  if (g[0] === 0x2001 && (g[1] === 0 || (g[1]! & 0xfff0) === 0x0010)) return false
  // Unique local fc00::/7
  if ((g[0]! & 0xfe00) === 0xfc00) return false
  // Link-local fe80::/10
  if ((g[0]! & 0xffc0) === 0xfe80) return false
  // Site-local fec0::/10 (deprecated)
  if ((g[0]! & 0xffc0) === 0xfec0) return false
  // Multicast ff00::/8
  if ((g[0]! & 0xff00) === 0xff00) return false

  return true
}

export function isPublicIpAddress(ip: string): boolean {
  const ipVersion = net.isIP(ip)
  if (ipVersion === 4) {
    const parsed = parseIpv4ToUint32(ip)
    return parsed !== null && isPublicIpv4Uint32(parsed)
  }
  if (ipVersion === 6) {
    const groups = parseIpv6ToGroups(ip)
    return groups !== null && isPublicIpv6Groups(groups)
  }
  return false
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.+$/, '')
  if (!normalized) return true
  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal')
  ) {
    return true
  }
  return false
}

const defaultLookup: LookupFn = async (hostname) => {
  return dnsLookup(hostname, { all: true, verbatim: true })
}

export async function validatePublicHttpsUrl(
  rawUrl: string,
  lookup: LookupFn = defaultLookup
): Promise<{ url: URL; address: LookupAddress }> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid URL' })
  }

  if (parsed.protocol !== 'https:') {
    throw createError({ statusCode: 400, statusMessage: 'Only public HTTPS URLs are allowed' })
  }

  if (parsed.username || parsed.password) {
    throw createError({ statusCode: 400, statusMessage: 'URLs with credentials are not allowed' })
  }

  const rawHost = parsed.hostname.replace(/^\[(.*)\]$/, '$1')
  if (isBlockedHostname(rawHost)) {
    throw createError({ statusCode: 400, statusMessage: 'Target host is not a public HTTPS host' })
  }

  const literalFamily = net.isIP(rawHost)
  if (literalFamily === 4 || literalFamily === 6) {
    if (!isPublicIpAddress(rawHost)) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Target IP address must be a public address'
      })
    }
    return {
      url: parsed,
      address: { address: rawHost, family: literalFamily }
    }
  }

  let resolved: LookupAddress[]
  try {
    resolved = await lookup(rawHost)
  } catch {
    throw createError({
      statusCode: 400,
      statusMessage: 'Target hostname could not be resolved'
    })
  }

  if (!resolved.length || resolved.some((entry) => !isPublicIpAddress(entry.address))) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Target hostname resolves to a non-public address'
    })
  }

  return {
    url: parsed,
    address: resolved[0]!
  }
}

const defaultSendRequest: SendRequestFn = (url, method, pinnedAddress) => {
  return new Promise<RawPingResponse>((resolve, reject) => {
    const req = https.request(
      url,
      {
        method,
        timeout: REQUEST_TIMEOUT_MS,
        lookup: (_hostname, options, callback) => {
          if (typeof options === 'object' && options !== null && 'all' in options && options.all) {
            callback(null, [pinnedAddress])
          } else {
            callback(null, pinnedAddress.address, pinnedAddress.family)
          }
        }
      },
      (res) => {
        const chunks: Buffer[] = []
        let totalBytes = 0

        res.on('data', (chunk: Buffer) => {
          if (totalBytes >= MAX_RESPONSE_BYTES) return
          const remaining = MAX_RESPONSE_BYTES - totalBytes
          const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk
          chunks.push(slice)
          totalBytes += slice.length
        })

        res.on('end', () => {
          const headers: Record<string, string> = {}
          for (const [key, value] of Object.entries(res.headers)) {
            if (Array.isArray(value)) {
              headers[key] = value.join(', ')
            } else if (value !== undefined) {
              headers[key] = value
            }
          }

          let body = Buffer.concat(chunks).toString('utf8')
          const contentType = headers['content-type'] || ''
          if (contentType.includes('application/json')) {
            try {
              body = JSON.stringify(JSON.parse(body), null, 2)
            } catch {
              // Keep original text if not valid JSON
            }
          }

          resolve({
            status: res.statusCode ?? 0,
            statusText: res.statusMessage ?? '',
            headers,
            body
          })
        })

        res.on('error', reject)
      }
    )

    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('Request timed out'), { code: 'ETIMEDOUT' }))
    })
    req.on('error', reject)
    req.end()
  })
}

export function normalizePingMethod(method: unknown): AllowedPingMethod {
  const candidate = typeof method === 'string' ? method.toUpperCase() : 'GET'
  if ((ALLOWED_PING_METHODS as readonly string[]).includes(candidate)) {
    return candidate as AllowedPingMethod
  }
  throw createError({ statusCode: 400, statusMessage: 'Unsupported HTTP method' })
}

export async function executePublicHttpsPing(
  input: { url: string; method?: string },
  deps: { lookup?: LookupFn; sendRequest?: SendRequestFn } = {}
): Promise<PingResult> {
  const lookup = deps.lookup ?? defaultLookup
  const sendRequest = deps.sendRequest ?? defaultSendRequest

  let currentMethod = normalizePingMethod(input.method ?? 'GET')
  let target = await validatePublicHttpsUrl(input.url, lookup)

  const start = performance.now()
  let redirects = 0

  while (true) {
    let response: RawPingResponse
    try {
      response = await sendRequest(target.url, currentMethod, target.address)
    } catch (error: any) {
      const end = performance.now()
      return {
        success: false,
        error: error.message,
        code: error.code,
        cause: error.cause,
        duration: Math.round(end - start)
      }
    }

    const isRedirect =
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308

    const locationHeader = response.headers.location || response.headers.Location
    if (isRedirect && locationHeader) {
      redirects += 1
      if (redirects > MAX_REDIRECTS) {
        throw createError({ statusCode: 400, statusMessage: 'Too many redirects' })
      }

      let nextUrl: string
      try {
        nextUrl = new URL(locationHeader, target.url).toString()
      } catch {
        throw createError({ statusCode: 400, statusMessage: 'Invalid redirect URL' })
      }

      target = await validatePublicHttpsUrl(nextUrl, lookup)

      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) &&
          currentMethod !== 'GET' &&
          currentMethod !== 'HEAD')
      ) {
        currentMethod = 'GET'
      }
      continue
    }

    const end = performance.now()
    return {
      success: response.status >= 200 && response.status < 300,
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      body: response.body,
      duration: Math.round(end - start)
    }
  }
}
