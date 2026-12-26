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
