import { beforeEach, describe, expect, it, vi } from 'vitest'

import { wrapChatToolsForExecution } from '../../../../../server/utils/chat/tool-execution'

const db = vi.hoisted(() => {
  const rows: any[] = []
  const sameCall = (where: any) =>
    rows.find(
      (row) =>
        row.turnId === where.turnId_toolCallId.turnId &&
        row.toolCallId === where.turnId_toolCallId.toolCallId
    )
  return {
    rows,
    events: [] as any[],
    chatTurnToolExecution: {
      findUnique: async ({ where }: any) => sameCall(where) ?? null,
      findMany: async ({ where }: any) =>
        rows.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value)),
      upsert: async ({ where, create, update }: any) => {
        const row = sameCall(where)
        if (row) Object.assign(row, update)
        else rows.push({ id: `execution-${rows.length + 1}`, ...create })
      },
      update: async ({ where, data }: any) => Object.assign(sameCall(where), data)
    }
  }
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    chatTurnToolExecution: db.chatTurnToolExecution,
    chatTurnEvent: { create: async ({ data }: any) => db.events.push(data) }
  }
}))

const execute = vi.fn()
const args = { workout_id: 'workout-1', notes: 'Felt good' }

/** Runs the tool in a turn of one lineage, the way a retried approval does. */
function run(turnId: string, toolCallId = 'call-1') {
  const tools = wrapChatToolsForExecution(
    { update_workout_notes: { execute } },
    { turnId, lineageId: 'lineage-1' }
  )
  return tools.update_workout_notes!.execute!(args, { toolCallId })
}

describe('chat tool execution records', () => {
  beforeEach(() => {
    db.rows.length = 0
    db.events.length = 0
    execute.mockReset()
  })

  it.each([
    [{ error: 'Workout not found' }, 'Workout not found'],
    [{ success: false, message: 'No matching workout.' }, 'No matching workout.'],
    [{ success: false }, 'Tool execution failed']
  ])('records %j as failed and runs the tool again on retry', async (failure, error) => {
    execute.mockResolvedValueOnce(failure).mockResolvedValueOnce({ success: true })

    await expect(run('turn-1')).resolves.toEqual(failure)
    expect(db.rows[0]).toMatchObject({ status: 'FAILED', error, result: failure })
    expect(db.events.at(-1)).toMatchObject({ type: 'tool_call_failed', data: { error } })

    await expect(run('turn-2')).resolves.toEqual({ success: true })
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('records a thrown error as failed', async () => {
    execute.mockRejectedValue(new Error('database down'))

    await expect(run('turn-1')).rejects.toThrow('database down')
    expect(db.rows[0]).toMatchObject({ status: 'FAILED', error: 'database down' })
  })

  it('reuses a successful change within the lineage', async () => {
    const result = { success: true, message: 'Notes saved.' }
    execute.mockResolvedValue(result)

    await expect(run('turn-1')).resolves.toEqual(result)
    await expect(run('turn-1')).resolves.toEqual(result)
    await expect(run('turn-2', 'call-2')).resolves.toEqual(result)

    expect(execute).toHaveBeenCalledTimes(1)
    expect(db.rows.map(({ status }) => status)).toEqual(['COMPLETED', 'COMPLETED'])
  })

  it('does not reuse an error result that an older version recorded as completed', async () => {
    execute.mockResolvedValue({ success: true })
    await run('turn-1')
    db.rows[0].result = { error: 'Workout not found' }

    await expect(run('turn-1')).resolves.toEqual({ success: true })
    db.rows[0].result = { error: 'Workout not found' }
    await expect(run('turn-2')).resolves.toEqual({ success: true })
    expect(execute).toHaveBeenCalledTimes(3)
  })

  it('makes the same change once when the model asks for it twice in one step', async () => {
    const result = { success: true }
    execute.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return result
    })
    const tools = wrapChatToolsForExecution(
      { update_workout_notes: { execute }, get_workout: { execute } },
      { turnId: 'turn-1', lineageId: 'lineage-1' }
    )
    const callTwice = (toolName: string) =>
      Promise.all(
        ['a', 'b'].map((id) => tools[toolName]!.execute!(args, { toolCallId: `${toolName}-${id}` }))
      )

    await expect(callTwice('update_workout_notes')).resolves.toEqual([result, result])
    expect(execute).toHaveBeenCalledTimes(1)

    await callTwice('get_workout')
    expect(execute).toHaveBeenCalledTimes(3)
  })

  it('runs the second of two identical changes when the first one failed', async () => {
    execute.mockRejectedValueOnce(new Error('database down')).mockResolvedValue({ success: true })
    const tools = wrapChatToolsForExecution(
      { update_workout_notes: { execute } },
      { turnId: 'turn-1', lineageId: 'lineage-1' }
    )
    const calls = ['a', 'b'].map((toolCallId) =>
      tools.update_workout_notes!.execute!(args, { toolCallId })
    )

    await expect(calls[0]).rejects.toThrow('database down')
    await expect(calls[1]).resolves.toEqual({ success: true })
  })

  it('does not report or repeat a saved change when recording it fails', async () => {
    const { update } = db.chatTurnToolExecution
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.chatTurnToolExecution.update = async () => {
      throw new Error('connection lost')
    }
    execute.mockResolvedValue({ success: true })
    const tools = wrapChatToolsForExecution(
      { update_workout_notes: { execute } },
      { turnId: 'turn-1', lineageId: 'lineage-1' }
    )
    const call = (toolCallId: string) => tools.update_workout_notes!.execute!(args, { toolCallId })

    try {
      await expect(call('a')).resolves.toEqual({ success: true })
      await expect(call('b')).resolves.toEqual({ success: true })
    } finally {
      db.chatTurnToolExecution.update = update
    }

    expect(execute).toHaveBeenCalledTimes(1)
    expect(db.rows[0]).toMatchObject({ status: 'STARTED' })
  })
})

describe('wrapChatToolsForExecution without a stored turn', () => {
  it('makes the same change once', async () => {
    const execute = vi.fn(async () => ({ success: true }))
    const tools = wrapChatToolsForExecution({ log_nutrition_meal: { execute } })
    const call = (toolCallId: string) =>
      tools.log_nutrition_meal!.execute!({ name: 'milk' }, { toolCallId })

    await Promise.all([call('a'), call('b')])

    expect(execute).toHaveBeenCalledTimes(1)
  })
})

describe.each([
  ['with a stored turn', { turnId: 'turn-1', lineageId: 'lineage-1' }],
  ['without a stored turn', undefined]
])('a value that was replaced within one answer, %s', (_name, context) => {
  const setWater = { date: '2026-12-01', volume_ml: 500, mode: 'SET' }
  let nextCall = 0
  const start = () => {
    const tools = wrapChatToolsForExecution(
      { log_hydration_intake: { execute } },
      context && { ...context }
    )
    return (args: any) =>
      tools.log_hydration_intake!.execute!(args, { toolCallId: `water-${(nextCall += 1)}` })
  }

  beforeEach(() => {
    db.rows.length = 0
    execute.mockReset().mockResolvedValue({ success: true })
  })

  it('is saved again', async () => {
    const call = start()
    await call(setWater)
    await call({ ...setWater, volume_ml: 750 })
    await call(setWater)
    await call(setWater)

    expect(execute.mock.calls.map(([args]) => args.volume_ml)).toEqual([500, 750, 500])
  })

  it('is not saved again after a change of another day', async () => {
    const call = start()
    await call(setWater)
    await call({ ...setWater, date: '2026-12-02' })
    await call(setWater)

    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('does not append the same note twice', async () => {
    const tools = wrapChatToolsForExecution(
      { update_workout_notes: { execute }, update_workout: { execute } },
      context && { ...context }
    )
    const append = (toolCallId: string) =>
      tools.update_workout_notes!.execute!({ workout_id: 'w', notes: 'Windy' }, { toolCallId })
    await append('note-1')
    await tools.update_workout!.execute!({ workout_id: 'w', rpe: 5 }, { toolCallId: 'edit' })
    await append('note-2')

    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('does not add the same drink twice', async () => {
    const call = start()
    await call({ ...setWater, mode: 'ADD' })
    await call({ ...setWater, mode: 'ADD', volume_ml: 250 })
    await call({ ...setWater, mode: 'ADD' })

    expect(execute).toHaveBeenCalledTimes(2)
  })
})

describe('repeats and approvals of a stored turn', () => {
  beforeEach(() => {
    db.rows.length = 0
    execute.mockReset().mockResolvedValue({ success: true })
  })

  it('does not run finished changes again when an interrupted turn is retried', async () => {
    for (const turnId of ['turn-1', 'turn-2']) {
      const tools = wrapChatToolsForExecution(
        { reschedule_planned_workout: { execute } },
        { turnId, lineageId: 'lineage-1' }
      )
      for (const new_date of ['2026-12-02', '2026-12-03']) {
        await tools.reschedule_planned_workout!.execute!(
          { workout_id: 'workout-1', new_date },
          { toolCallId: `${turnId}-${new_date}` }
        )
      }
    }

    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('checks an approved action before it runs, but not one that already ran', async () => {
    const refusal = { success: false, error: 'Changed.' }
    const refuseBeforeRun = vi.fn().mockResolvedValueOnce(refusal).mockResolvedValueOnce(null)
    const tools = wrapChatToolsForExecution(
      { update_workout_notes: { execute } },
      { turnId: 'turn-1', lineageId: 'lineage-1' }
    )
    const approve = () =>
      tools.update_workout_notes!.execute!(args, {
        toolCallId: 'call-1',
        context: { refuseBeforeRun }
      })

    await expect(approve()).resolves.toEqual(refusal)
    expect(execute).not.toHaveBeenCalled()
    expect(db.rows[0]).toMatchObject({ status: 'FAILED', error: 'Changed.' })

    await expect(approve()).resolves.toEqual({ success: true })
    await expect(approve()).resolves.toEqual({ success: true })
    expect(refuseBeforeRun).toHaveBeenCalledTimes(2)
    expect(execute).toHaveBeenCalledTimes(1)
  })
})

it('creates a sport profile once when the same request is repeated', async () => {
  db.rows.length = 0
  execute.mockReset().mockResolvedValue({ success: true })
  const tools = wrapChatToolsForExecution(
    { update_sport_settings: { execute } },
    { turnId: 'turn-1', lineageId: 'lineage-1' }
  )
  for (const [toolCallId, args] of [
    ['a', { name: 'Cycling', ftp: 250 }],
    ['b', { name: 'Running', lthr: 170 }],
    ['c', { name: 'Cycling', ftp: 250 }],
    ['d', { id: 'p', ftp: 200 }],
    ['e', { id: 'p', ftp: 210 }],
    ['f', { id: 'p', ftp: 200 }]
  ] as const) {
    await tools.update_sport_settings!.execute!(args, { toolCallId })
  }

  expect(execute.mock.calls.map(([args]) => args.name ?? args.ftp)).toEqual([
    'Cycling',
    'Running',
    200,
    210,
    200
  ])
})
