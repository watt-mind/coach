import { defineEventHandler, readMultipartFormData, createError } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import crypto from 'crypto'
import { dispatchTask } from '../../utils/task-dispatcher'
import {
  acceptFitFileAgain,
  isCurrentFitFile,
  isRejectedFitFile
} from '../../utils/fit-file-versions'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Upload FIT file',
    description: 'Uploads a .fit file for processing and ingestion.',
    security: [{ bearerAuth: [] }],
    requestBody: {
      content: {
        'multipart/form-data': {
          schema: {
            type: 'object',
            properties: {
              file: {
                type: 'string',
                format: 'binary',
                description: 'The .fit file to upload'
              },
              name: {
                type: 'string',
                description:
                  'Optional activity name to use for the imported workout title. Falls back to the uploaded filename.'
              },
              metadata: {
                type: 'string',
                description:
                  'Optional JSON string containing raw development data (rawJson). With several files, send one part per file in the order of the files. A single part without a platformSessionId counts for all of them.'
              },
              refreshExisting: {
                type: 'string',
                enum: ['true', 'false'],
                description:
                  'With "true", a file for a health platform session that is stored already is processed again into the same workout. Fields the athlete edited are kept.'
              },
              confirmOnly: {
                type: 'string',
                enum: ['true', 'false'],
                description:
                  'With "true", only tells whether the same file is processed: "stored", "queued", "failed" when it holds no usable activity, or "unknown". Nothing is stored or queued.'
              }
            }
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                message: { type: 'string' },
                confirmOnly: {
                  type: 'boolean',
                  description: 'Set for a confirmOnly upload.'
                },
                refreshed: {
                  type: 'boolean',
                  description:
                    'Set for a refreshExisting or confirmOnly upload whose file is fully processed. Until then the answer is "queued", and uploading the same file again tells when it is done.'
                },
                results: {
                  type: 'object',
                  properties: {
                    total: { type: 'integer' },
                    processed: { type: 'integer' },
                    duplicates: { type: 'integer' },
                    failed: { type: 'integer' },
                    errors: { type: 'array', items: { type: 'string' } },
                    items: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          filename: { type: 'string' },
                          state: {
                            type: 'string',
                            enum: ['queued', 'stored', 'failed', 'unknown']
                          },
                          fitFileId: { type: 'string' },
                          workoutId: { type: 'string' },
                          jobId: { type: 'string' },
                          refreshed: { type: 'boolean' }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      },
      400: { description: 'Invalid file or missing upload' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' }
    }
  }
})

export const MAX_FIT_FILES_PER_REQUEST = 100
export const MAX_FIT_FILE_BYTES = 25 * 1024 * 1024
export const MAX_FIT_UPLOAD_TOTAL_BYTES = 100 * 1024 * 1024

/** The metadata of a file, and the id of the health platform session that it names. */
function readMetadata(data: Buffer): { rawJson: any; stableExternalId?: string } {
  let rawJson: any = null
  try {
    rawJson = JSON.parse(data.toString())
  } catch (e) {
    console.warn('Failed to parse metadata JSON', e)
  }
  const healthSource =
    rawJson?.source === 'healthkit' || rawJson?.source === 'health_connect'
      ? rawJson.source
      : undefined
  const platformSessionId =
    typeof rawJson?.platformSessionId === 'string' && rawJson.platformSessionId.trim()
      ? rawJson.platformSessionId.trim()
      : undefined
  return {
    rawJson,
    stableExternalId:
      healthSource && platformSessionId
        ? `health_${healthSource}_${platformSessionId}`.slice(0, 500)
        : undefined
  }
}

export default defineEventHandler(async (event) => {
  // Check authentication (supports Session, API Key, and OAuth Token)
  const user = await requireAuth(event, ['workout:write'])

  const rawContentLength = event.node?.req?.headers?.['content-length']
  const contentLength = Number(
    Array.isArray(rawContentLength) ? rawContentLength[0] : rawContentLength
  )
  if (Number.isFinite(contentLength) && contentLength > MAX_FIT_UPLOAD_TOTAL_BYTES) {
    throw createError({
      statusCode: 413,
      statusMessage: 'Upload exceeds the 100 MB total size limit.'
    })
  }

  // Read multipart form data
  const body = await readMultipartFormData(event)
  if (!body || body.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'No file uploaded'
    })
  }

  // Find all file parts
  const fileParts = body.filter((part) => part.name === 'file')
  if (fileParts.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'File field missing'
    })
  }

  if (fileParts.length > MAX_FIT_FILES_PER_REQUEST) {
    throw createError({
      statusCode: 400,
      statusMessage: `Too many files uploaded at once (maximum ${MAX_FIT_FILES_PER_REQUEST} files per request).`
    })
  }

  let totalBytes = 0
  for (const part of fileParts) {
    const size = part.data?.length ?? 0
    if (size > MAX_FIT_FILE_BYTES) {
      throw createError({
        statusCode: 413,
        statusMessage: 'Uploaded file exceeds the 25 MB per-file size limit.'
      })
    }
    totalBytes += size
    if (totalBytes > MAX_FIT_UPLOAD_TOTAL_BYTES) {
      throw createError({
        statusCode: 413,
        statusMessage: 'Upload exceeds the 100 MB total size limit.'
      })
    }
  }

  const results = {
    total: fileParts.length,
    processed: 0,
    duplicates: 0,
    failed: 0,
    errors: [] as string[],
    items: [] as Array<{
      filename: string
      state: 'queued' | 'stored' | 'failed' | 'unknown'
      fitFileId?: string
      workoutId?: string
      jobId?: string
      refreshed?: boolean
    }>
  }

  // Extract metadata if present
  const metadataParts = body.filter((part) => part.name === 'metadata')
  const nameParts = body
    .filter((part) => part.name === 'name')
    .map((part) => part.data.toString().trim())
    .filter(Boolean)

  const metadata = metadataParts.map((part) => readMetadata(part.data))
  if (fileParts.length > 1) {
    const sessionIds = fileParts
      .map((_, index) => (metadata.length === 1 ? metadata[0] : metadata[index])?.stableExternalId)
      .filter(Boolean)
    if (
      (metadata.length > 1 && metadata.length !== fileParts.length) ||
      new Set(sessionIds).size < sessionIds.length
    ) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Send one metadata part per file, each with its own platformSessionId.'
      })
    }
  }

  const oauthAppId = event.context.authType === 'oauth' ? event.context.oauthAppId : undefined
  const hasFlag = (name: string) =>
    body.some((part) => part.name === name && part.data.toString().trim() === 'true')
  const refreshExisting = hasFlag('refreshExisting')
  const confirmOnly = hasFlag('confirmOnly')

  // Process each file
  for (const [index, filePart] of fileParts.entries()) {
    try {
      const activityName = nameParts[index] || nameParts[0] || undefined
      const filename = filePart.filename || 'upload.fit'
      const { rawJson = null, stableExternalId } =
        (metadata.length === 1 ? metadata[0] : metadata[index]) ?? {}

      const hash = crypto.createHash('sha256').update(filePart.data).digest('hex')

      const existingWorkout = stableExternalId
        ? await prisma.workout.findUnique({
            where: {
              userId_source_externalId: {
                userId: user.id,
                source: 'fit_file',
                externalId: stableExternalId
              }
            },
            select: { id: true, fitFile: { select: { id: true, hash: true, createdAt: true } } }
          })
        : null
      const currentFile = isCurrentFitFile(existingWorkout?.fitFile)
        ? existingWorkout?.fitFile
        : null
      const processedFile = currentFile?.hash === hash ? currentFile : null

      if (confirmOnly) {
        const file =
          processedFile && existingWorkout
            ? { ...processedFile, workoutId: existingWorkout.id }
            : await prisma.fitFile.findFirst({
                where: {
                  userId: user.id,
                  hash,
                  ...(existingWorkout ? { workoutId: null } : {})
                },
                orderBy: { workoutId: { sort: 'asc', nulls: 'last' } },
                select: { id: true, workoutId: true, createdAt: true }
              })
        const workoutId = file?.workoutId
        if (file && isRejectedFitFile(file)) {
          results.failed++
          results.errors.push(`${filename}: The file contains no readable activity data.`)
          results.items.push({ filename, state: 'failed', fitFileId: file.id })
          continue
        }
        results.items.push({
          filename,
          state: workoutId ? 'stored' : file ? 'queued' : 'unknown',
          ...(file ? { fitFileId: file.id } : {}),
          ...(workoutId ? { workoutId, refreshed: true } : {})
        })
        continue
      }

      // Also a processed file counts as the latest one again, before those still waiting.
      const isProcessed = Boolean(
        processedFile &&
        existingWorkout &&
        (await acceptFitFileAgain(processedFile.id, existingWorkout.id))
      )

      // Check if file already exists for this user
      let existing = isProcessed
        ? null
        : await prisma.fitFile.findFirst({
            where: {
              userId: user.id,
              hash: hash,
              // A stored session can only take a file that no workout uses, from an attempt that
              // did not finish.
              ...(existingWorkout ? { workoutId: null } : {})
            },
            select: {
              id: true,
              workoutId: true,
              workout: { select: { source: true, externalId: true } }
            }
          })
      const isUnfinishedImport = Boolean(existingWorkout && !currentFile && existing)

      if (existingWorkout && (isProcessed || (!refreshExisting && !isUnfinishedImport))) {
        results.duplicates++
        results.items.push({
          filename,
          state: 'stored',
          workoutId: existingWorkout.id,
          ...(refreshExisting ? { refreshed: true } : {})
        })
        continue
      }
      const refreshedWorkoutId = refreshExisting ? existingWorkout?.id : undefined

      if (existing && !(await acceptFitFileAgain(existing.id))) existing = null

      if (existing && !refreshedWorkoutId) {
        let jobId: string | undefined
        // The athlete may have deleted a session of a multisport file. Only an upload by hand brings
        // it back: apps send their files again by themselves.
        const canRestore =
          event.context.authType === 'session' &&
          !stableExternalId &&
          existing.workout?.source === 'fit_file' &&
          !existing.workout.externalId.startsWith('health_')
        if (existing.workoutId && stableExternalId) {
          // Backfill durable platform identity for a hash duplicate created by
          // an older client/server version that used a filename-derived id. A workout that belongs
          // to another session keeps the id by which that one is corrected.
          await prisma.workout.updateMany({
            where: {
              id: existing.workoutId,
              userId: user.id,
              source: 'fit_file',
              NOT: { externalId: { startsWith: 'health_' } }
            },
            data: { externalId: stableExternalId }
          })
        } else if (!existing.workoutId || canRestore) {
          const taskRun = await dispatchTask(
            'ingest-fit-file',
            {
              userId: user.id,
              fitFileId: existing.id,
              activityName,
              rawJson,
              oauthAppId,
              externalId: stableExternalId,
              ...(canRestore ? { restoreDeleted: true } : {})
            },
            { concurrencyKey: user.id, tags: [`user:${user.id}`] }
          )
          jobId = taskRun.id
        }
        // A file whose import never finished is no duplicate: it is processed now.
        if (existing.workoutId) results.duplicates++
        else results.processed++
        results.items.push({
          filename,
          state: existing.workoutId ? 'stored' : 'queued',
          fitFileId: existing.id,
          workoutId: existing.workoutId || undefined,
          ...(jobId ? { jobId } : {}),
          ...(existing.workoutId && refreshExisting ? { refreshed: true } : {})
        })
        continue
      }

      // Create fit file record
      const fitFile =
        existing ??
        (await prisma.fitFile.create({
          data: {
            userId: user.id,
            filename,
            fileData: Buffer.from(filePart.data),
            hash: hash,
            createdAt: new Date()
          },
          select: { id: true }
        }))

      const fitFileId = fitFile.id

      // Trigger ingestion task
      const taskRun = await dispatchTask(
        'ingest-fit-file',
        {
          userId: user.id,
          fitFileId: fitFileId,
          activityName,
          rawJson,
          oauthAppId,
          externalId: stableExternalId,
          // Only workers of the previous release go by it.
          ...(refreshedWorkoutId ? { refresh: true } : {})
        },
        {
          concurrencyKey: user.id,
          tags: [`user:${user.id}`]
        }
      )

      results.processed++
      results.items.push({
        filename,
        state: 'queued',
        fitFileId,
        jobId: taskRun.id,
        ...(refreshedWorkoutId ? { workoutId: refreshedWorkoutId } : {})
      })
    } catch (error: any) {
      results.failed++
      results.errors.push(`${filePart.filename}: ${error.message}`)
      results.items.push({
        filename: filePart.filename || 'upload.fit',
        state: 'failed'
      })
    }
  }

  return {
    success: results.processed > 0 || results.duplicates > 0 || (confirmOnly && !results.failed),
    ...(confirmOnly ? { confirmOnly: true } : {}),
    ...(results.items.some((item) => item.refreshed) ? { refreshed: true } : {}),
    message: `Processed ${results.processed} files. ${results.duplicates} duplicates. ${results.failed} failed.`,
    results
  }
})
