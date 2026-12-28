import { generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const findMany = vi.hoisted(() => vi.fn(async (): Promise<any[]> => []))
vi.mock('../../../../server/utils/db', () => ({ prisma: { chatMessage: { findMany } } }))

const bucketCalls = vi.hoisted(() => ({
  save: vi.fn(),
  copy: vi.fn(),
  delete: vi.fn(),
  deleteFiles: vi.fn()
}))

const PLAIN = 'https://storage.googleapis.com/private-files/chat'
const own = `${PLAIN}/user-1/aaaa-1111.jpg`
const foreign = `${PLAIN}/user-2/bbbb-2222.jpg`
const publicFile = 'https://storage.googleapis.com/public-assets/uploads/user-1/old.jpg'
const file = (url: string) => ({ type: 'file', url, mediaType: 'image/jpeg' })

// Uses the real storage client: signing needs no request, the rest is stubbed.
describe('chat files', () => {
  let chat: typeof import('../../../../server/utils/chat-files')
  let upload: (event: any) => Promise<any>
  const authType = { current: 'session' }
  let parts: any[] = []

  beforeAll(async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' }
    })
    vi.stubEnv('GCS_PRIVATE_BUCKET_NAME', 'private-files')
    vi.stubEnv('GCS_BUCKET_NAME', 'public-assets')
    vi.stubEnv(
      'GCS_KEY_JSON',
      JSON.stringify({
        type: 'service_account',
        client_email: 'app@test-project.iam.gserviceaccount.com',
        private_key: privateKey
      })
    )
    vi.stubGlobal('defineRouteMeta', () => {})
    vi.stubGlobal('defineEventHandler', (handler: any) => handler)
    vi.stubGlobal('readMultipartFormData', async () => parts)
    vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))
    vi.resetModules()
    vi.doMock('../../../../server/utils/auth-guard', () => ({
      requireAuth: async (event: any) => {
        event.context.authType = authType.current
        return { id: 'user-1' }
      }
    }))
    const { Bucket, File } = await import('@google-cloud/storage')
    vi.spyOn(File.prototype, 'save').mockImplementation(async function (this: any) {
      bucketCalls.save(this.bucket.name, this.name)
    } as any)
    vi.spyOn(File.prototype, 'copy').mockImplementation(async function (this: any, to: any) {
      bucketCalls.copy(this.name, to.name)
    } as any)
    vi.spyOn(File.prototype, 'delete').mockImplementation(async function (this: any) {
      bucketCalls.delete(this.bucket.name, this.name)
    } as any)
    vi.spyOn(Bucket.prototype, 'deleteFiles').mockImplementation(async function (
      this: any,
      query: any
    ) {
      bucketCalls.deleteFiles(this.name, query)
    } as any)
    chat = await import('../../../../server/utils/chat-files')
    upload = (await import('../../../../server/api/storage/upload.post')).default as any
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('signs the own files, drops those of others and leaves the rest', async () => {
    const [message, text] = await chat.signChatMessages(
      [
        { parts: [{ type: 'text', text: 'Hi' }, file(own), file(foreign), file(publicFile)] },
        { content: 'x' } as any
      ],
      'user-1'
    )

    expect(message!.parts).toHaveLength(3)
    expect(message!.parts![1].url).toMatch(/^https:\/\/storage\.googleapis\.com\/private-files\//)
    expect(new URL(message!.parts![1].url).searchParams.get('X-Goog-Expires')).toBe('5400')
    expect(message!.parts![2]).toEqual(file(publicFile))
    expect(text).toEqual({ content: 'x' })
  })

  it('leaves out a file that cannot be signed, unless it is required', async () => {
    const { File } = await import('@google-cloud/storage')
    const sign = vi.spyOn(File.prototype, 'getSignedUrl')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const messages = [{ parts: [{ type: 'text', text: 'Hi' }, file(own), file(publicFile)] }]

    sign.mockRejectedValueOnce(new Error('no signature') as never)
    const [message] = await chat.signChatMessages(messages, 'user-1')
    expect(message!.parts).toEqual([{ type: 'text', text: 'Hi' }, file(publicFile)])
    expect(log).toHaveBeenCalledTimes(1)

    sign.mockRejectedValueOnce(new Error('no signature') as never)
    await expect(chat.signChatMessages(messages, 'user-1', { required: true })).rejects.toThrow(
      'no signature'
    )

    sign.mockRestore()
    log.mockRestore()
  })

  it('gives the same address throughout a half-hour window', async () => {
    const window = 30 * 60 * 1000
    const start = Math.floor(Date.now() / window) * window
    const signAt = async (offset: number) => {
      vi.setSystemTime(start + offset)
      return (await chat.signChatFiles([file(own)], 'user-1'))[0]!.url
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const first = await signAt(1000)

      expect(await signAt(window - 1000)).toBe(first)
      expect(await signAt(window)).not.toBe(first)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stores a signed address without its signature, and refuses files of others', async () => {
    const signed = await chat.signChatFiles([file(own)], 'user-1')

    expect(chat.toStoredChatFiles([...signed, file(publicFile)], 'user-1')).toEqual([
      file(own),
      file(publicFile)
    ])
    for (const url of [
      foreign,
      `${foreign}?X-Goog-Signature=1`,
      `${PLAIN}/user-1/../user-2/b.jpg`
    ]) {
      expect(() => chat.toStoredChatFiles([file(url)], 'user-1')).toThrow('Unknown attachment')
    }
  })

  it('keeps a file that a remaining chat still uses', async () => {
    findMany.mockResolvedValueOnce([{ files: null }, { files: [file(own)] }])
    await chat.deleteChatFiles([file(own)], 'user-1')
    expect(bucketCalls.delete).not.toHaveBeenCalled()
  })

  it('deletes only the own private files of a chat, and the folder of a deleted account', async () => {
    await chat.deleteChatFiles([file(own), file(own), file(foreign), file(publicFile)], 'user-1')
    expect(bucketCalls.delete.mock.calls).toEqual([['private-files', 'chat/user-1/aaaa-1111.jpg']])

    await chat.deleteAllChatFiles('user-1')
    expect(bucketCalls.deleteFiles.mock.calls).toEqual([
      ['private-files', { prefix: 'chat/user-1/' }]
    ])
    await expect(chat.deleteAllChatFiles('')).rejects.toThrow('Not a private folder')
  })

  it('gives an imported copy of an account its own files (CW-1250)', async () => {
    const { UserUniverseImporter } =
      await import('../../../../server/utils/data-management/importer')
    const update = vi.fn()
    const prisma: any = {
      user: {
        findUnique: async ({ where }: any) => (where.id ? { id: 'user-1' } : null),
        create: async ({ data }: any) => data
      },
      chatRoom: { createMany: vi.fn(), deleteMany: vi.fn() },
      chatParticipant: { createMany: vi.fn() },
      chatMessage: { createMany: vi.fn(), update }
    }
    prisma.$transaction = (run: any) => run(prisma)
    vi.spyOn(console, 'log').mockImplementationOnce(() => {})

    const files = [file(own), file(foreign), file(publicFile)]
    const rooms = [
      {
        id: 'room',
        messages: [
          { id: 'm1', files },
          { id: 'm2', files: null }
        ]
      }
    ]
    const user = await new UserUniverseImporter(prisma).import(
      { profile: { id: 'user-1', email: 'a@example.com' }, ai: { rooms } },
      { emailOverride: 'copy@example.com' }
    )

    const copy = `chat/${user.id}/aaaa-1111.jpg`
    expect(user.id).not.toBe('user-1')
    expect(bucketCalls.copy.mock.calls).toEqual([['chat/user-1/aaaa-1111.jpg', copy]])
    expect(update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'm1' },
      data: { files: [file(own.replace('user-1', user.id)), file(foreign), file(publicFile)] }
    })
  })

  it.each([
    ['session', 'chat', 'private-files'],
    ['oauth', null, 'private-files'],
    ['api_key', null, 'private-files'],
    ['session', null, 'public-assets']
  ])('uploads by %s with purpose %s to %s', async (auth, purpose, bucket) => {
    bucketCalls.save.mockClear()
    authType.current = auth
    parts = [
      ...(purpose ? [{ name: 'purpose', data: Buffer.from(purpose) }] : []),
      {
        name: 'file',
        filename: 'a.b/../jpg',
        type: 'image/jpeg',
        data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
      }
    ]

    const result = await upload({ context: {} })

    expect(bucketCalls.save.mock.calls[0]![0]).toBe(bucket)
    expect(result.url).toContain(`/${bucket}/`)
    if (bucket === 'private-files') {
      expect(result.filename).toMatch(/^chat\/user-1\/[\w-]+\.\w+$/)
      expect(result.url).toContain('X-Goog-Signature=')
    }
  })

  it('keeps chat files in the public bucket when no private one is set', async () => {
    vi.stubEnv('GCS_PRIVATE_BUCKET_NAME', '')
    const messages = [{ parts: [file(own)] }]

    expect(await chat.signChatMessages(messages, 'user-1')).toBe(messages)
    expect(chat.toStoredChatFiles([file(own)], 'user-1')).toEqual([file(own)])
    await chat.deleteAllChatFiles('user-1')
    expect((await upload({ context: {} })).url).toContain('/public-assets/')

    vi.stubEnv('GCS_PRIVATE_BUCKET_NAME', 'private-files')
  })
})
