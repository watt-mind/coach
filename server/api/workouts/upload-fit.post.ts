import { defineEventHandler, readMultipartFormData, createError } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import crypto from 'crypto'
import { dispatchTask } from '../../utils/task-dispatcher'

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
                description: 'Optional JSON string containing raw development data (rawJson)'
              },
              refreshExisting: {
                type: 'string',
                enum: ['true', 'false'],
                description:
                  'With "true", a file for a health platform session that is stored already is processed again into the same workout. Fields the athlete edited are kept.'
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
                refreshed: {
                  type: 'boolean',
                  description:
                    'Set for a refreshExisting upload whose file is fully processed. Until then the answer is "queued", and uploading the same file again tells when it is done.'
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
                          state: { type: 'string', enum: ['queued', 'stored', 'failed'] },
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

export default defineEventHandler(async (event) => {
  // Check authentication (supports Session, API Key, and OAuth Token)
  const user = await requireAuth(event, ['workout:write'])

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

  const results = {
    total: fileParts.length,
    processed: 0,
    duplicates: 0,
    failed: 0,
    errors: [] as string[],
    items: [] as Array<{
      filename: string
      state: 'queued' | 'stored' | 'failed'
      fitFileId?: string
      workoutId?: string
      jobId?: string
      refreshed?: boolean
    }>
  }

  // Extract metadata if present
  const metadataPart = body.find((part) => part.name === 'metadata')
  const nameParts = body
    .filter((part) => part.name === 'name')
    .map((part) => part.data.toString().trim())
    .filter(Boolean)

  let rawJson: any = null
  if (metadataPart) {
    try {
      rawJson = JSON.parse(metadataPart.data.toString())
    } catch (e) {
      console.warn('Failed to parse metadata JSON', e)
    }
  }

  const oauthAppId = event.context.authType === 'oauth' ? event.context.oauthAppId : undefined
  const healthSource =
    rawJson?.source === 'healthkit' || rawJson?.source === 'health_connect'
      ? rawJson.source
      : undefined
  const platformSessionId =
    typeof rawJson?.platformSessionId === 'string' && rawJson.platformSessionId.trim()
      ? rawJson.platformSessionId.trim()
      : undefined
  const stableExternalId =
    healthSource && platformSessionId
      ? `health_${healthSource}_${platformSessionId}`.slice(0, 500)
      : undefined

  const refreshExisting = body.some(
    (part) => part.name === 'refreshExisting' && part.data.toString().trim() === 'true'
  )

  // Process each file
  for (const [index, filePart] of fileParts.entries()) {
    try {
      const activityName = nameParts[index] || nameParts[0] || undefined
      const filename = filePart.filename || 'upload.fit'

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
            select: { id: true, fitFile: { select: { hash: true } } }
          })
        : null
      // A file is linked to its workout once its streams and load are saved.
      const isProcessed = existingWorkout?.fitFile?.hash === hash

      // Check if file already exists for this user
      const existing = isProcessed
        ? null
        : await prisma.fitFile.findFirst({
            where: {
              userId: user.id,
              hash: hash,
              // A stored session can only take a file that no workout uses, from an attempt that
              // did not finish.
              ...(existingWorkout ? { workoutId: null } : {})
            }
          })
      const isUnfinishedImport = Boolean(existingWorkout && !existingWorkout.fitFile && existing)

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

      // Sent again, so it is the athlete's latest file: the import goes by the time of arrival.
      if (existing && !existing.workoutId) {
        await prisma.fitFile.updateMany({
          where: { id: existing.id, workoutId: null },
          data: { createdAt: new Date() }
        })
      }

      if (existing && !refreshedWorkoutId) {
        let jobId: string | undefined
        if (existing.workoutId && stableExternalId) {
          // Backfill durable platform identity for a hash duplicate created by
          // an older client/server version that used a filename-derived id.
          await prisma.workout.updateMany({
            where: { id: existing.workoutId, userId: user.id, source: 'fit_file' },
            data: { externalId: stableExternalId }
          })
        } else if (!existing.workoutId) {
          const taskRun = await dispatchTask(
            'ingest-fit-file',
            {
              userId: user.id,
              fitFileId: existing.id,
              activityName,
              rawJson,
              oauthAppId,
              externalId: stableExternalId
            },
            { concurrencyKey: user.id, tags: [`user:${user.id}`] }
          )
          jobId = taskRun.id
        }
        results.duplicates++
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
            hash: hash
          }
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
    success: results.processed > 0 || results.duplicates > 0,
    ...(results.items.some((item) => item.refreshed) ? { refreshed: true } : {}),
    message: `Processed ${results.processed} files. ${results.duplicates} duplicates. ${results.failed} failed.`,
    results
  }
})
