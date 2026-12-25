import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { requireAuthMock, uploadPublicAssetMock, uploadChatFileMock, hasPrivateChatFilesMock } =
  vi.hoisted(() => ({
    requireAuthMock: vi.fn(),
    uploadPublicAssetMock: vi.fn(),
    uploadChatFileMock: vi.fn(),
    hasPrivateChatFilesMock: vi.fn()
  }))

let multipartParts: any[] = []
let handler: (event: any) => Promise<any>

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: requireAuthMock
}))

vi.mock('../../../../../server/utils/storage', () => ({
  uploadPublicAsset: uploadPublicAssetMock
}))

vi.mock('../../../../../server/utils/chat-files', () => ({
  hasPrivateChatFiles: hasPrivateChatFilesMock,
  uploadChatFile: uploadChatFileMock
}))

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d
])
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50
])
const SVG_BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>')

describe('POST /api/storage/upload', () => {
  beforeAll(async () => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('readMultipartFormData', async () => multipartParts)
    vi.stubGlobal('createError', (err: any) => {
      const error: any = new Error(err.message || err.statusMessage || 'Error')
      error.statusCode = err.statusCode
      return error
    })
    handler = (await import('../../../../../server/api/storage/upload.post')).default as any
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    multipartParts = []
    requireAuthMock.mockResolvedValue({ id: 'user-1' })
    hasPrivateChatFilesMock.mockReturnValue(false)
    uploadPublicAssetMock.mockImplementation(
      async (_buf: Buffer, filename: string) => `https://cdn.example.com/${filename}`
    )
  })

  it('rejects SVG uploads by MIME type and by content', async () => {
    multipartParts = [
      { name: 'file', filename: 'logo.svg', type: 'image/svg+xml', data: SVG_BYTES }
    ]
    await expect(handler({ context: { authType: 'session' } })).rejects.toMatchObject({
      statusCode: 400
    })

    multipartParts = [{ name: 'file', filename: 'logo.png', type: 'image/png', data: SVG_BYTES }]
    await expect(handler({ context: { authType: 'session' } })).rejects.toMatchObject({
      statusCode: 400
    })
  })

  it('sets stored extension and content type from detected file bytes rather than filename', async () => {
    multipartParts = [{ name: 'file', filename: 'photo.html', type: 'image/jpeg', data: PNG_BYTES }]

    const result = await handler({ context: { authType: 'session' } })

    expect(result.filename).toMatch(/^uploads\/user-1\/[\w-]+\.png$/)
    expect(uploadPublicAssetMock).toHaveBeenCalledWith(
      PNG_BYTES,
      expect.stringMatching(/^uploads\/user-1\/[\w-]+\.png$/),
      'image/png'
    )
  })

  it('accepts valid JPEG and WebP uploads', async () => {
    multipartParts = [{ name: 'file', filename: 'pic.bin', type: 'image/jpeg', data: JPEG_BYTES }]
    const jpgResult = await handler({ context: { authType: 'session' } })
    expect(jpgResult.filename).toMatch(/\.jpg$/)

    multipartParts = [{ name: 'file', filename: 'pic.bin', type: 'image/webp', data: WEBP_BYTES }]
    const webpResult = await handler({ context: { authType: 'session' } })
    expect(webpResult.filename).toMatch(/\.webp$/)
  })

  it.each([
    ['iso4', 'mp4', 'ftypiso4\0\0\0\0hvc1'],
    ['3gp7', 'mp4', 'ftyp3gp7\0\0\0\0'],
    ['QuickTime without ftyp', 'mov', 'wide\0\0\0\0mdat']
  ])('accepts phone videos: %s', async (_, extension, content) => {
    const data = Buffer.from(`\0\0\0\x14${content}`, 'latin1')
    multipartParts = [{ name: 'file', filename: 'clip', type: 'video/mp4', data }]
    const result = await handler({ context: { authType: 'session' } })
    expect(result.filename).toMatch(new RegExp(`\\.${extension}$`))
  })
})
