import { generateKeyPairSync } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { CRC32C } from '@google-cloud/storage'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message) as any
  error.statusCode = err.statusCode
  return error
})

type CapturedRequest = {
  authorization?: string
  method?: string
  url?: string
  contentType?: string
  body: Buffer
}

const readBody = (req: IncomingMessage) =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })

// The auth library bundled with the storage client, so its token exchange can
// be stubbed without reaching Google.
const storageRequire = createRequire(
  createRequire(import.meta.url).resolve('@google-cloud/storage')
)
const { JWT } = storageRequire('google-auth-library')

const crc32cOf = (data: Buffer) => {
  const crc = new CRC32C()
  crc.update(data)
  return crc.toString()
}

// Exercises the real @google-cloud/storage client (credentials, transport,
// multipart upload, upload validation) against a local fake of the GCS JSON API.
describe('uploadPublicAsset', () => {
  let server: Server
  let requests: CapturedRequest[]
  let respondWith: { status: number; body: (upload: Buffer) => unknown }
  let uploadPublicAsset: typeof import('../../../../server/utils/storage').uploadPublicAsset
  const originalRefreshToken = JWT.prototype.refreshTokenNoCache

  beforeAll(async () => {
    JWT.prototype.refreshTokenNoCache = async () => ({
      res: null,
      tokens: {
        access_token: 'fake-access-token',
        token_type: 'Bearer',
        expiry_date: Date.now() + 3_600_000
      }
    })

    server = createServer(async (req, res) => {
      const body = await readBody(req)
      requests.push({
        authorization: req.headers.authorization,
        method: req.method,
        url: req.url,
        contentType: req.headers['content-type'],
        body
      })
      const uploaded = extractMultipartMedia(body, req.headers['content-type'])
      res.writeHead(respondWith.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(respondWith.body(uploaded)))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo

    vi.stubEnv('STORAGE_EMULATOR_HOST', `http://127.0.0.1:${port}`)
    vi.stubEnv('GCS_BUCKET_NAME', 'test-public-assets')
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' }
    })
    vi.stubEnv(
      'GCS_KEY_JSON',
      JSON.stringify({
        type: 'service_account',
        project_id: 'test-project',
        client_email: 'uploader@test-project.iam.gserviceaccount.com',
        private_key: privateKey
      })
    )
    vi.stubEnv('NODE_ENV', 'test')
    vi.resetModules()
    ;({ uploadPublicAsset } = await import('../../../../server/utils/storage'))
  })

  afterAll(async () => {
    JWT.prototype.refreshTokenNoCache = originalRefreshToken
    vi.unstubAllEnvs()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  beforeEach(() => {
    requests = []
    respondWith = {
      status: 200,
      body: (upload) => ({
        bucket: 'test-public-assets',
        name: 'logos/team.png',
        size: String(upload.length),
        crc32c: crc32cOf(upload)
      })
    }
  })

  it('uploads with a single multipart request carrying content type and cache metadata', async () => {
    const payload = Buffer.from('fake-png-bytes')

    const url = await uploadPublicAsset(payload, 'logos/team.png', 'image/png')

    expect(url).toBe('https://storage.googleapis.com/test-public-assets/logos/team.png')
    expect(requests).toHaveLength(1)
    const [request] = requests
    expect(request!.authorization).toBe('Bearer fake-access-token')
    expect(request!.method).toBe('POST')
    expect(request!.url).toContain('/upload/storage/v1/b/test-public-assets/o')
    expect(request!.url).toContain('uploadType=multipart')
    expect(request!.url).toContain('name=logos%2Fteam.png')
    expect(request!.contentType).toMatch(/^multipart\/related/)
    const body = request!.body.toString('utf8')
    expect(body).toContain('"contentType":"image/png"')
    expect(body).toContain('"cacheControl":"public, max-age=31536000"')
    expect(body).toContain('fake-png-bytes')
  })

  it('accepts Uint8Array input', async () => {
    const url = await uploadPublicAsset(new Uint8Array([1, 2, 3]), 'logos/team.png', 'image/png')

    expect(url).toBe('https://storage.googleapis.com/test-public-assets/logos/team.png')
    expect(requests).toHaveLength(1)
  })

  it('maps a GCS API error to a 500', async () => {
    respondWith = {
      status: 403,
      body: () => ({ error: { code: 403, message: 'Forbidden' } })
    }

    await expect(
      uploadPublicAsset(Buffer.from('x'), 'logos/team.png', 'image/png')
    ).rejects.toMatchObject({ statusCode: 500, message: 'Failed to upload asset' })
  })
})

function extractMultipartMedia(body: Buffer, contentType?: string): Buffer {
  const boundary = parseBoundary(contentType)
  if (!boundary) return body
  const parts = body.toString('latin1').split(`--${boundary}`)
  // parts: ['', metadata part, media part, '--\r\n']
  const media = parts[2] ?? ''
  const headerEnd = media.indexOf('\r\n\r\n')
  const content = media.slice(headerEnd + 4).replace(/\r\n$/, '')
  return Buffer.from(content, 'latin1')
}

function parseBoundary(contentType?: string): string | undefined {
  // The boundary value itself may contain "boundary=", so only the first
  // occurrence starts the parameter.
  const start = contentType?.indexOf('boundary=') ?? -1
  if (start === -1) return undefined
  const param = contentType!
    .slice(start + 'boundary='.length)
    .split(';')[0]!
    .trim()
  const value = param.startsWith('"') && param.endsWith('"') ? param.slice(1, -1) : param
  return value || undefined
}
