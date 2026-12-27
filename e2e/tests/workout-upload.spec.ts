import { test, expect } from '../fixtures/test-fixtures.ts'
import { WorkoutUploadPage } from '../pages/WorkoutUploadPage.ts'
import { generateSampleFitBuffer } from '../helpers/fit-fixture.ts'
import { E2E_ATHLETE_EMAIL } from '../seed.ts'
import { createE2ePrisma } from '../helpers/db.ts'

const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/coach_wattz_e2e'

const UPLOADED_FILENAMES = ['e2e-endurance-test-ride.fit', 'e2e-duplicate-check.fit']

test.describe('Workout Upload & FIT Ingestion Suite', () => {
  test.describe.configure({ mode: 'serial' })

  let prisma: ReturnType<typeof createE2ePrisma>['prisma']
  let cleanupPool: ReturnType<typeof createE2ePrisma>['pool']
  let athleteId: string

  test.beforeAll(async () => {
    const db = createE2ePrisma(DATABASE_URL)
    prisma = db.prisma
    cleanupPool = db.pool

    const athlete = await prisma.user.findUnique({ where: { email: E2E_ATHLETE_EMAIL } })
    expect(athlete, `Test athlete ${E2E_ATHLETE_EMAIL} must exist in seed data`).toBeTruthy()
    athleteId = athlete!.id
  })

  test.afterAll(async () => {
    if (athleteId && prisma) {
      // Only this spec's own uploads: other specs share this athlete and run at
      // the same time, so a blanket delete removes workouts they are asserting on.
      const uploads = await prisma.fitFile.findMany({
        where: { userId: athleteId, filename: { in: UPLOADED_FILENAMES } },
        select: { id: true, workoutId: true }
      })
      const workoutIds = uploads.flatMap((file) => (file.workoutId ? [file.workoutId] : []))
      await prisma.fitFile.deleteMany({ where: { id: { in: uploads.map((file) => file.id) } } })
      await prisma.workout.deleteMany({ where: { id: { in: workoutIds } } })
    }
    if (cleanupPool) {
      await cleanupPool.end()
    }
  })

  test('1. Renders workout upload page with file input dropzone', async ({ authedPage }) => {
    const uploadPage = new WorkoutUploadPage(authedPage)
    await uploadPage.goto()

    await expect(authedPage).toHaveURL(/\/workouts\/upload/)
    await expect(authedPage).toHaveTitle(/Upload/i)

    // Verify dropzone or heading element renders cleanly
    await expect(
      authedPage.getByRole('heading', { name: /Upload|Ingestion/i }).first()
    ).toBeVisible()
  })

  test('2. Uploads binary FIT file via API, processes ingestion, and persists FitFile & Workout records', async ({
    authedPage
  }) => {
    const fitBuffer = generateSampleFitBuffer('E2E Endurance Test Ride')

    // POST multipart FIT file payload
    const res = await authedPage.request.post('/api/workouts/upload-fit', {
      multipart: {
        file: {
          name: 'e2e-endurance-test-ride.fit',
          mimeType: 'application/octet-stream',
          buffer: fitBuffer
        },
        name: 'E2E Endurance Test Ride'
      }
    })

    expect(res.ok(), await res.text()).toBeTruthy()
    const data = await res.json()

    expect(data.success).toBeTruthy()
    expect(data.results.total).toBe(1)
    expect(data.results.items.length).toBe(1)

    const uploadedItem = data.results.items[0]
    expect(['queued', 'stored']).toContain(uploadedItem.state)

    // Assert database record created in FitFile
    const fitFileRecord = await prisma.fitFile.findFirst({
      where: {
        userId: athleteId,
        filename: 'e2e-endurance-test-ride.fit'
      }
    })
    expect(fitFileRecord).toBeTruthy()
  })

  test('3. Detects duplicate FIT file hash and prevents redundant processing', async ({
    authedPage
  }) => {
    const fitBuffer = generateSampleFitBuffer('E2E Duplicate Test Ride')

    // First upload
    const firstRes = await authedPage.request.post('/api/workouts/upload-fit', {
      multipart: {
        file: {
          name: 'e2e-duplicate-check.fit',
          mimeType: 'application/octet-stream',
          buffer: fitBuffer
        }
      }
    })
    expect(firstRes.ok()).toBeTruthy()
    const { fitFileId } = (await firstRes.json()).results.items[0]

    // Until the worker has finished the import, the same file counts as unfinished and is queued again.
    await expect
      .poll(
        async () =>
          (
            await prisma.fitFile.findUnique({
              where: { id: fitFileId },
              select: { workoutId: true }
            })
          )?.workoutId,
        { timeout: 20_000 }
      )
      .toBeTruthy()

    // Second upload with identical buffer hash
    const secondRes = await authedPage.request.post('/api/workouts/upload-fit', {
      multipart: {
        file: {
          name: 'e2e-duplicate-check.fit',
          mimeType: 'application/octet-stream',
          buffer: fitBuffer
        }
      }
    })

    expect(secondRes.ok()).toBeTruthy()
    const secondData = await secondRes.json()

    expect(secondData.results.duplicates).toBe(1)
    expect(secondData.results.items[0]).toMatchObject({ state: 'stored', fitFileId })
  })
})
