import { createError } from 'h3'
import { createPrivateKey } from 'node:crypto'
import { Storage } from '@google-cloud/storage'

const BUCKET_NAME = process.env.GCS_BUCKET_NAME || 'coach-wattz-public-assets'

// Never logs the parse error: its message can quote part of the key.
const readCredentials = () => {
  if (!process.env.GCS_KEY_JSON) return undefined
  try {
    return JSON.parse(process.env.GCS_KEY_JSON)
  } catch {
    console.warn(
      'GCS_KEY_JSON is not valid JSON; ignoring it. Set it to the key file contents on one line, or unset it.'
    )
    return undefined
  }
}

// Initialize storage client
const getStorage = () => {
  const options: any = {
    projectId: process.env.GCLOUD_PROJECT || 'coach-app-481412'
  }

  // In production, we prefer environment variable for secrets
  const credentials = readCredentials()
  if (credentials) {
    options.credentials = credentials
  } else if (process.env.NODE_ENV === 'development') {
    // In development, try to load from local file
    // The library handles keyFilename resolution relative to cwd
    options.keyFilename = 'gcs-key.json'
  }

  return new Storage(options)
}

const storage = getStorage()

/** Whether GCS_KEY_JSON holds credentials; a service account key must also be able to sign. */
export const isStorageConfigured = () => {
  try {
    const { type, client_email, private_key } = JSON.parse(process.env.GCS_KEY_JSON || '')
    // Other credential types, such as external_account, have no key of their own.
    if (type && type !== 'service_account') return true
    createPrivateKey(private_key)
    return Boolean(client_email)
  } catch {
    // Never logged: the error can quote part of the key.
    return false
  }
}

/** Asks Google if this account may add files to the bucket, without adding one. */
export const canUploadPublicAssets = async (): Promise<boolean> => {
  const [granted] = await storage
    .bucket(BUCKET_NAME)
    .iam.testPermissions(['storage.objects.create'])
  return granted['storage.objects.create'] === true
}

/**
 * Uploads a file to the public assets bucket
 * @param fileBuffer - The file content
 * @param filename - The target filename (e.g. 'logos/my-team.png')
 * @param contentType - MIME type of the file
 * @returns The public URL of the uploaded file
 */
export const uploadPublicAsset = async (
  fileBuffer: Buffer | Uint8Array,
  filename: string,
  contentType?: string
): Promise<string> => {
  try {
    const bucket = storage.bucket(BUCKET_NAME)
    const file = bucket.file(filename)

    await file.save(Buffer.from(fileBuffer), {
      contentType,
      resumable: false, // Disable resumable uploads for small files (faster)
      metadata: {
        cacheControl: 'public, max-age=31536000' // Cache for 1 year
      }
    })

    // Return the public URL
    // Since we granted Storage Object Viewer to allUsers on the bucket,
    // this public URL will be accessible.
    return `https://storage.googleapis.com/${BUCKET_NAME}/${filename}`
  } catch (error) {
    console.error('GCS Upload Error:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to upload asset'
    })
  }
}

const privateBucket = () => {
  const name = process.env.GCS_PRIVATE_BUCKET_NAME
  if (!name) throw new Error('GCS_PRIVATE_BUCKET_NAME is not set')
  return storage.bucket(name)
}

/** Stores a file that can only be read through a signed address. */
export const uploadPrivateAsset = async (
  fileBuffer: Buffer | Uint8Array,
  filename: string,
  contentType?: string
) => {
  await privateBucket()
    .file(filename)
    .save(Buffer.from(fileBuffer), {
      contentType,
      resumable: false,
      metadata: { cacheControl: 'private, max-age=3600' }
    })
}

const SIGNING_WINDOW_MS = 30 * 60 * 1000

/**
 * An address that opens a private file for at least `validForMs`. It is the same for every call
 * within a window, so that browsers can cache the file.
 */
export const signPrivateAsset = async (filename: string, validForMs: number) => {
  const accessibleAt = Math.floor(Date.now() / SIGNING_WINDOW_MS) * SIGNING_WINDOW_MS
  const [url] = await privateBucket()
    .file(filename)
    .getSignedUrl({
      version: 'v4',
      action: 'read',
      accessibleAt,
      expires: accessibleAt + SIGNING_WINDOW_MS + validForMs
    })
  return url
}

export const copyPrivateAsset = async (from: string, to: string) => {
  const bucket = privateBucket()
  await bucket.file(from).copy(bucket.file(to))
}

export const deletePrivateAsset = async (filename: string) => {
  await privateBucket().file(filename).delete({ ignoreNotFound: true })
}

/** Deletes every private file below a folder; `prefix` must end with a slash. */
export const deletePrivateFolder = async (prefix: string) => {
  if (!/^[^/]+\/[^/]+\/$/.test(prefix)) throw new Error('Not a private folder')
  await privateBucket().deleteFiles({ prefix })
}
