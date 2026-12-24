import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  classifyChatSkills,
  composeSkillInstructions,
  looksLikeDirectDateQuestion,
  selectToolsForSkills
} from '../../../../../server/utils/chat/skills'
import { temporalTools } from '../../../../../server/utils/ai-tools/temporal'

const generateObject = vi.hoisted(() => vi.fn())
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateObject
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { llmUsage: { create: vi.fn().mockResolvedValue(null) } }
}))

describe('CW-197: direct date questions', () => {
  beforeEach(() => generateObject.mockReset())

  it.each([
    "what's today's date?",
    'What’s today’s date?',
    'What is the date today',
    'What day is it?',
    'Hey, what day is it today?',
    'Which day of the week is it?',
    'What date was last Tuesday?',
    'What was the date last Tuesday?',
    "What was last Tuesday's date?",
    'When was last Tuesday?',
    'And what date is next Friday please?',
    'what day was yesterday',
    'Milyen nap van ma?',
    'Hányadika volt múlt kedden?',
    'Welcher Tag ist heute?',
    'Welches Datum war letzten Dienstag?',
    '¿Qué día es hoy?',
    '¿Qué fecha fue el martes pasado?',
    'Quel jour sommes-nous ?',
    'Quelle était la date de mardi dernier ?',
    'Che giorno è oggi?',
    'Che data era martedì scorso?',
    'Welke dag is het vandaag?',
    'Welke datum was afgelopen dinsdag?',
    'Какое сегодня число?',
    'Какое число было в прошлый вторник?',
    '今日は何日ですか？',
    '先週の火曜日は何日でしたか？',
    '今天几号？',
    '上周二是几号？',
    'What is the date?',
    'What was the date yesterday?',
    'Milyen nap volt tegnap?',
    'Welches Datum war es gestern?',
    'Welcher Tag war letzte Woche?',
    '¿Qué fecha fue ayer?',
    "Quelle était la date d'hier ?",
    'Che data era ieri?',
    'Welke datum was het gisteren?'
  ])('detects "%s"', (text) => {
    expect(looksLikeDirectDateQuestion(text)).toBe(true)
  })

  it.each([
    '',
    'hello',
    'What did I do last Tuesday?',
    'What day is my long run?',
    'What date is my next race?',
    'Move my ride to next Tuesday',
    'What day is it? Log my lunch for yesterday.',
    'Welcher Tag ist mein langer Lauf?',
    '¿Qué día es mi carrera?',
    '今天几号有训练？',
    // A word that is not a day refers to something that has to be looked up.
    'What date was last workout?',
    '¿Qué día fue el entrenamiento pasado?',
    'Welcher Tag war letzten Lauf?',
    'Welke dag was vorige training?',
    'Che data era gara scorsa?',
    'Milyen nap volt múlt futás?',
    'Quelle était la date de course dernier ?',
    'Какое число было в прошлый забег?',
    '先週の何曜日は何日でしたか？',
    '上周跑是几号？',
    // A past or future question without a day refers to the conversation.
    'What was the date?',
    'What will be the date?',
    'What day was it?',
    'Milyen nap volt?',
    'Welches Datum war es?',
    '¿Qué fecha fue?',
    'Quelle était la date ?',
    'Che data era?',
    'Welke datum was het?',
    'Какое было число?',
    '何日でしたか？',
    '是几号？'
  ])('leaves "%s" to the router', (text) => {
    expect(looksLikeDirectDateQuestion(text)).toBe(false)
  })

  it('attaches the date tool without calling the router', async () => {
    const selection = await classifyChatSkills({
      userId: 'user-1',
      turnId: 'turn-1',
      messages: [{ role: 'user', content: 'What date was last Tuesday?' }]
    })

    expect(generateObject).not.toHaveBeenCalled()
    const tools = selectToolsForSkills(
      { resolve_temporal_reference: {}, get_current_time: {}, get_recent_workouts: {} },
      selection.skillIds,
      { useTools: selection.useTools }
    )
    expect(Object.keys(tools).sort()).toEqual(['get_current_time', 'resolve_temporal_reference'])
    expect(composeSkillInstructions('Base', selection.skillIds, { useTools: true })).toContain(
      'resolve_temporal_reference'
    )
  })

  it('applies a day offset from the athlete’s today when no base date is given', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-10T23:30:00Z'))
    const { resolve_temporal_reference } = temporalTools('user-1', 'Europe/Budapest')

    const result = await resolve_temporal_reference.execute!({ offset_days: -3 }, {} as any)

    expect(result).toMatchObject({ success: true, resolved_date: '2026-03-08' })
    vi.useRealTimers()
  })
})
