import { v4 as uuidv4 } from 'uuid'
import { requireAuth } from '../../utils/auth-guard'
import { uploadPublicAsset } from '../../utils/storage'
import { hasPrivateChatFiles, uploadChatFile } from '../../utils/chat-files'

function normalizeMediaType(mediaType?: string) {
  if (!mediaType) return ''
  return mediaType.split(';')[0]?.trim().toLowerCase() || ''
}

export default defineEventHandler(async (event) => {
  // Session, API key, or OAuth Bearer with chat:write (mobile companion).
  const user = await requireAuth(event, ['chat:write'])

  // 2. Read Multipart Data
  const files = await readMultipartFormData(event)
  if (!files || files.length === 0) {
    throw createError({ statusCode: 400, message: 'No file uploaded' })
  }

  const purpose = files.find((part) => part.name === 'purpose')?.data.toString()
  const file = files.find((part) => part.filename)
  if (!file || !file.filename) {
    throw createError({ statusCode: 400, message: 'Invalid file' })
  }

  // 3. Validation (Basic)
  const validTypes = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/svg+xml',
    'image/gif',
    'image/heic',
    'image/heif',
    'image/avif',
    'image/bmp',
    'image/tiff',
    'video/webm',
    'video/mp4',
    'video/ogg',
    'video/quicktime'
  ]
  const mediaType = normalizeMediaType(file.type)

  if (!mediaType || !validTypes.includes(mediaType)) {
    throw createError({
      statusCode: 400,
      message: `Invalid file type: ${file.type}. Only supported image and video files are allowed.`
    })
  }

  const isVideo = mediaType.startsWith('video/')
  const MAX_SIZE = isVideo ? 40 * 1024 * 1024 : 15 * 1024 * 1024
  if (file.data.length > MAX_SIZE) {
    throw createError({
      statusCode: 400,
      message: isVideo ? 'File too large. Max 40MB for video.' : 'File too large. Max 15MB.'
    })
  }

  // 4. Generate unique filename to prevent collisions
  // Extract extension or default to bin if unknown
  const ext = file.filename.split('.').pop() || 'bin'
  const userId = user.id || 'anonymous'
  const uniqueFilename = `uploads/${userId}/${uuidv4()}.${ext}`

  // 5. Upload
  // Only the pages for public profiles need a public file, and they run in a web session.
  const isPrivate = purpose === 'chat' || event.context.authType !== 'session'
  try {
    if (isPrivate && hasPrivateChatFiles()) {
      return { success: true, ...(await uploadChatFile(user.id, file.data, ext, mediaType)) }
    }

    const url = await uploadPublicAsset(file.data, uniqueFilename, mediaType)

    return {
      success: true,
      url,
      filename: uniqueFilename
    }
  } catch (error: any) {
    console.error('Upload failed:', error)
    throw createError({
      statusCode: 500,
      message: 'Upload failed'
    })
  }
})
