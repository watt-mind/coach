import { randomUUID } from 'node:crypto'
import { createError } from 'h3'
import { prisma } from './db'
import {
  copyPrivateAsset,
  deletePrivateAsset,
  deletePrivateFolder,
  signPrivateAsset,
  uploadPrivateAsset
} from './storage'

/**
 * Files attached to a chat are private. The database keeps their plain address, which nobody can
 * open; whoever may read the chat gets a signed one that works for at least an hour.
 */
const VALID_FOR_MS = 60 * 60 * 1000
const HOST = 'https://storage.googleapis.com'

const bucketName = () => process.env.GCS_PRIVATE_BUCKET_NAME || null

/** Without a private bucket, as on self-hosted servers, chat files stay in the public one. */
export const hasPrivateChatFiles = () => bucketName() !== null

const plainUrl = (path: string) => `${HOST}/${bucketName()}/${path}`

/** The owner and path of a private chat file, from its plain or signed address. */
function parsePrivateUrl(url: unknown) {
  const bucket = bucketName()
  if (!bucket || typeof url !== 'string' || !url.startsWith(`${HOST}/${bucket}/`)) return null
  const path = url.slice(HOST.length + bucket.length + 2).split(/[?#]/)[0]!
  const ownerId = /^chat\/([\w-]+)\/[\w-]+\.\w+$/.exec(path)?.[1] ?? null
  return { path, ownerId }
}

export async function uploadChatFile(
  userId: string,
  data: Buffer | Uint8Array,
  extension: string,
  mediaType: string
) {
  const path = `chat/${userId}/${randomUUID()}.${/^\w{1,8}$/.test(extension) ? extension : 'bin'}`
  await uploadPrivateAsset(data, path, mediaType)
  return { url: await signPrivateAsset(path, VALID_FOR_MS), filename: path }
}

/** What to store for the files of a message this user sends. */
export function toStoredChatFiles<T extends { url: string }>(files: T[], userId: string): T[] {
  return files.map((file) => {
    const found = parsePrivateUrl(file.url)
    if (!found) return file
    if (found.ownerId !== userId) {
      throw createError({ statusCode: 400, message: 'Unknown attachment' })
    }
    return { ...file, url: plainUrl(found.path) }
  })
}

interface SignOptions {
  /** Fail instead of leaving out a file that cannot be signed. */
  required?: boolean
}

/** Gives the user's own private files an address that opens, and leaves out anybody else's. */
export async function signChatFiles<T>(
  files: T[],
  userId: string,
  { required = false }: SignOptions = {}
): Promise<T[]> {
  const signed = await Promise.all(
    files.map(async (file: any) => {
      const found = parsePrivateUrl(file?.url)
      if (!found) return file
      if (found.ownerId !== userId) return null
      try {
        return { ...file, url: await signPrivateAsset(found.path, VALID_FOR_MS) }
      } catch (error) {
        if (required) throw error
        console.error('Failed to sign a chat file', { path: found.path, error })
        return null
      }
    })
  )
  return signed.filter((file) => file !== null)
}

export async function signChatMessages<T extends { parts?: any[] }>(
  messages: T[],
  userId: string,
  options?: SignOptions
): Promise<T[]> {
  if (!hasPrivateChatFiles()) return messages
  return Promise.all(
    messages.map(async (message) =>
      Array.isArray(message?.parts)
        ? { ...message, parts: await signChatFiles(message.parts, userId, options) }
        : message
    )
  )
}

/** Deletes the user's own private files among `files` that none of their remaining chats uses. */
export async function deleteChatFiles(files: unknown[], userId: string) {
  const ownPaths = (list: unknown[]) =>
    list
      .map((file: any) => parsePrivateUrl(file?.url))
      .flatMap((found) => (found?.ownerId === userId ? [found.path] : []))
  const paths = new Set(ownPaths(files))
  if (paths.size === 0) return

  const remaining = await prisma.chatMessage.findMany({
    where: { senderId: userId, room: { deletedAt: null } },
    select: { files: true }
  })
  for (const path of ownPaths(filesOfMessages(remaining))) paths.delete(path)
  await Promise.all([...paths].map(deletePrivateAsset))
}

export const filesOfMessages = (messages: { files: unknown }[]) =>
  messages.flatMap(({ files }) => (Array.isArray(files) ? files : []))

/** Copies a user's private files to another account and returns the list with the new addresses. */
export async function copyChatFiles<T>(files: T[], fromUserId: string, toUserId: string) {
  return Promise.all(
    files.map(async (file: any): Promise<T> => {
      const found = parsePrivateUrl(file?.url)
      if (found?.ownerId !== fromUserId) return file
      const path = found.path.replace(`chat/${fromUserId}/`, `chat/${toUserId}/`)
      try {
        await copyPrivateAsset(found.path, path)
        return { ...file, url: plainUrl(path) }
      } catch (error) {
        console.error('Failed to copy a chat file', { path: found.path, error })
        return file
      }
    })
  )
}

/** All chat files of a user, also those that were uploaded but never sent. */
export async function deleteAllChatFiles(userId: string) {
  if (hasPrivateChatFiles()) await deletePrivateFolder(`chat/${userId}/`)
}
