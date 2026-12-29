import { describe, expect, it } from 'vitest'
import { buildReview, reviewReasons, type ReviewTurn } from '../../../cli/debug/chat-review'
import { personalTerms, redactPersonalData } from '../../../server/utils/chat/review-redaction'

const turn = (values: Partial<ReviewTurn> = {}): ReviewTurn => ({
  turnId: '11111111-2222-3333-4444-555555555555',
  roomId: 'room',
  userId: 'user-1',
  status: 'COMPLETED',
  isRetry: false,
  failedTools: 0,
  createdAt: new Date('2027-01-02T10:00:00Z'),
  question: 'How was my ride?',
  answer: 'Good.',
  reply: null,
  person: ['Anna Example', 'anna.example@mail.test'],
  ...values
})

describe('personal data in reviewed chats', () => {
  const terms = personalTerms(['Anna Example', 'anna.example@mail.test', '山田太郎', null, ''])

  it.each([
    ["I'm Anna, Annas ride", "I'm [name], [name] ride"],
    ['EXAMPLE wrote to anna.example@mail.test', '[name] wrote to [email]'],
    ['山田太郎です', '[name]です'],
    ['See https://www.strava.com/athletes/12 and @anna_rides', 'See [link] and [account]'],
    ['Call +36 30 123 4567 or 06301234567', 'Call [phone] or [phone]'],
    ['Start at 47.59612, 19.35515', 'Start at [place]'],
    ['id 11111111-2222-3333-4444-555555555555', 'id [id]']
  ])('removes it from %s', (text, expected) => {
    expect(redactPersonalData(text, terms)).toBe(expected)
  })

  it.each([
    ['László Nagy', 'Szia, Laszlo vagyok, Laszlonak', 'Szia, [name] vagyok, [name]'],
    ['László Nagy', 'La\u0301szlo\u0301 here', '[name] here'],
    ['László Nagy', 'laszlonagy, nagylaszlo', '[name], [name]'],
    ['László Nagy', 'Nagyon fáradt, nagyobb terhelés', 'Nagyon fáradt, nagyobb terhelés'],
    ['Zoé Müller', 'Zoe Muller, Zoe Mueller', '[name], [name]'],
    ['Anna Kovács', 'Annával futottam, Annánál, Kovacs', '[name] futottam, [name], [name]'],
    ['Анна Иванова', 'Анны, Анне, Анной Ивановой', '[name], [name], [name] [name]'],
    ['山田太郎', '山田です、太郎です、山田 太郎', '[name]です、[name]です、[name]'],
    ['王小明', '我是小明', '我是[name]'],
    ['김민수', '민수입니다', '[name]입니다'],
    ["Pat O'Brien", 'O’Brien, OBrien', '[name], [name]'],
    ['Tim Lea', 'Tims times: learn to lead, tim', '[name] times: learn to lead, [name]'],
    ['Jo Li', 'Hi I am Jo, jo', 'Hi I am [name], jo'],
    ['x', 'strava.com/athletes/12 t.me/xyz', '[link] [link]'],
    ['x', 'my strava id 12345678, ID: 4321', 'my strava id [id], ID: [id]'],
    [
      'x',
      '555-123-4567, (555) 123-4567, 30 123 4567, 06.12.34.56.78',
      '[phone], [phone], [phone], [phone]'
    ]
  ])('removes what %s is called or reached by from %s', (name, text, expected) => {
    expect(redactPersonalData(text, personalTerms([name]))).toBe(expected)
  })

  it.each([
    '07/01/2027 08:30 and 07.01.27 08:30',
    '2027-01-02 10:00, 200 250 300 W, 1200 kcal/day, 4.5 min/km',
    '3x10 min at 250 W, 4:30/km, HR 145-155',
    'On 02.01.2027 I rode 102.5 km in 03:45:10',
    'Bananas and an annual plan'
  ])('keeps %s', (text) => {
    expect(redactPersonalData(text, terms)).toBe(text)
  })
})

describe('chats picked for review', () => {
  it('names the signs of trouble', () => {
    expect(reviewReasons(turn())).toEqual([])
    expect(
      reviewReasons(
        turn({ status: 'FAILED', isRetry: true, failedTools: 1, reply: 'How was my ride? ' })
      )
    ).toEqual(['failed', 'retry', 'tool', 'repeated'])
    expect(reviewReasons(turn({ question: 'I had chest pain today' }))).toEqual(['safety'])
    expect(reviewReasons(turn({ reply: "That's wrong, I ran" }))).toEqual(['complaint'])
    expect(reviewReasons(turn({ reply: 'Das stimmt nicht' }))).toEqual(['complaint'])
  })

  it('shows flagged chats, a few others and nothing that names the athlete', () => {
    const review = buildReview(
      [
        ...Array.from({ length: 10 }, () => turn()),
        turn({ userId: 'user-2', question: 'Anna here, I have a fever', status: 'FAILED' })
      ],
      5,
      2
    )
    expect(review).toMatchObject({ turns: 11, flagged: 1 })
    expect(review.chats.map((chat) => chat.reasons)).toEqual([
      ['failed', 'safety'],
      ['sample'],
      ['sample']
    ])
    expect(review.chats[0]).toMatchObject({
      athlete: 'athlete 1',
      question: '[name] here, I have a fever'
    })
    expect(JSON.stringify(review)).not.toMatch(/user-\d|Anna|Example|mail\.test/)
  })
})
