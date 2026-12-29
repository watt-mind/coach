import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'exercise-1')

const { model } = vi.hoisted(() => ({
  model: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), create: vi.fn() }
}))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: { strengthExerciseLibraryItem: model }
}))
vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../../server/utils/library-access', () => ({
  annotateLibraryOwner: (_context: unknown, item: unknown) => item,
  getLibraryAccessContext: () => ({ isCoaching: false }),
  getReadableLibraryOwnerIds: () => ['user-1'],
  getWritableLibraryOwnerId: () => 'user-1',
  parseLibraryScope: () => 'athlete'
}))

const patch = (await import('../../../../../../server/api/library/strength-exercises/[id].patch'))
  .default as any
const post = (await import('../../../../../../server/api/library/strength-exercises/index.post'))
  .default as any

const empty = { intent: '', movementPattern: '', notes: '', videoUrl: '', defaultRest: '' }
const fields = [...Object.keys(empty), 'rest']

const savedData = () => model.update.mock.calls[0]![0].data

describe('PATCH /api/library/strength-exercises/:id', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    model.findFirst.mockResolvedValue({ id: 'exercise-1' })
  })

  it('stores null for fields sent empty', async () => {
    await patch({ body: { title: 'Squat', ...empty, setRows: [{ value: '5' }] } })

    for (const field of fields) expect(savedData()[field], field).toBeNull()
  })

  it('keeps the rest derived from a set override when default rest is cleared', async () => {
    await patch({
      body: { title: 'Squat', defaultRest: '', setRows: [{ value: '5', restOverride: '2m' }] }
    })

    expect(savedData()).toMatchObject({ defaultRest: null, rest: '2m' })
  })

  it('leaves omitted fields untouched', async () => {
    await patch({ body: { title: 'Squat', setRows: [{ value: '5' }] } })

    // Prisma keeps the stored value for undefined.
    for (const field of fields) expect(savedData()[field], field).toBeUndefined()
  })

  it('still creates an exercise with empty fields', async () => {
    await post({ body: { title: 'Squat', ...empty } })

    const { data } = model.create.mock.calls[0]![0]
    for (const field of fields) expect(data[field], field).toBeUndefined()
  })
})

describe('PATCH /api/library/strength-exercises/:id with partial bodies', () => {
  const stored = {
    id: 'exercise-1',
    aliases: ['Back squat'],
    targetMuscleGroups: ['quads'],
    prescriptionMode: 'reps',
    loadMode: 'weight_kg',
    defaultRest: '90s',
    setRows: [
      { id: 'a', value: '5', loadValue: '100' },
      { id: 'b', value: '3', loadValue: '110' }
    ]
  }

  beforeEach(() => {
    vi.clearAllMocks()
    model.findFirst.mockResolvedValue(stored)
  })

  it('keeps aliases, muscle groups and set rows when only the title is sent', async () => {
    await patch({ body: { title: 'Squat' } })

    expect(savedData()).toEqual({ title: 'Squat' })
  })

  it('applies a shorthand field to the stored set rows', async () => {
    await patch({ body: { title: 'Squat', weight: '120' } })

    expect(savedData().setRows).toMatchObject([
      { id: 'a', value: '5', loadValue: '120' },
      { id: 'b', value: '3', loadValue: '120' }
    ])
    expect(savedData()).not.toHaveProperty('aliases')
  })

  it('keeps the set rows and modes when only the default rest changes', async () => {
    await patch({ body: { title: 'Squat', defaultRest: '2m' } })

    expect(savedData()).toMatchObject({
      defaultRest: '2m',
      loadMode: 'weight_kg',
      setRows: [{ value: '5' }, { value: '3' }]
    })
  })
})

it('returns the saved exercise on a repeated creation', async () => {
  vi.clearAllMocks()
  const body = { title: 'Squat', creationId: '6c444d14-61c8-41fc-b677-340c3e744220' }
  model.findUnique
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ id: body.creationId, userId: 'user-1' })
  model.create.mockImplementationOnce(({ data }) => data)
  expect((await post({ body })).id).toBe(body.creationId)
  expect((await post({ body })).id).toBe(body.creationId)
  expect(model.create).toHaveBeenCalledTimes(1)
})
